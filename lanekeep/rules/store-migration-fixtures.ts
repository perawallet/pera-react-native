/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import type { Node, RuleContext } from 'lanekeep'
import { TEST_SUPPORT, productionSource } from '../shared/scope.js'

const CALL_QUERY = `
    (call_expression
        function: (identifier) @fn
        arguments: (arguments) @args
        (#eq? @fn "guardedPersist")) @call
`

const CONST_QUERY =
    '(variable_declarator name: (identifier) @name value: (_) @value) @decl'

type LocationOverride = { fixtures: string; spec: string }

// Keyed by store name. `accounts-store` builds its payloads each run around
// keys minted on LocalNet, and that suite already proves every key still signs.
const FIXTURE_LOCATION_OVERRIDES: Readonly<Record<string, LocationOverride>> = {
    'accounts-store': {
        fixtures: 'conformance/src/suites/store-migration/fixtures.ts',
        spec: 'conformance/src/suites/store-migration/accountsStoreMigration.spec.ts',
    },
}

const UNRESOLVED = (what: 'name' | 'version' | 'options'): string =>
    `cannot read this store's ${what} statically: use a literal or a const declared in this file`

const dirOf = (path: string): string => path.slice(0, path.lastIndexOf('/'))

const literalOf = (ctx: RuleContext, node: Node): string | undefined => {
    const kind = ctx.kind(node)
    if (kind === 'number' || kind === 'true' || kind === 'false') {
        return ctx.text(node)
    }
    if (kind === 'string') {
        const fragment = ctx
            .namedChildren(node)
            .find(child => ctx.kind(child) === 'string_fragment')
        return fragment === undefined ? '' : ctx.text(fragment)
    }
    if (kind === 'template_string') {
        const text = ctx.text(node)
        return text === undefined || text.includes('${')
            ? undefined
            : text.slice(1, -1)
    }
    return undefined
}

/** Every `const NAME = <literal>` in the file, by name; a name declared twice with different values is dropped. */
const fileConsts = (ctx: RuleContext): Map<string, string> => {
    const seen = new Map<string, string | undefined>()
    for (const match of ctx.querySubtree(ctx.root, CONST_QUERY)) {
        const { name, value, decl } = match
        if (name === undefined || value === undefined || decl === undefined) {
            continue
        }
        const parent = ctx.parent(decl)
        if (
            parent === undefined ||
            ctx.kind(parent) !== 'lexical_declaration' ||
            !(ctx.text(parent) ?? '').startsWith('const')
        ) {
            continue
        }
        const id = ctx.text(name)
        if (id === undefined) continue
        const literal = literalOf(ctx, value)
        const earlier = seen.get(id)
        seen.set(id, seen.has(id) && earlier !== literal ? undefined : literal)
    }
    const consts = new Map<string, string>()
    for (const [id, literal] of seen) {
        if (literal !== undefined) consts.set(id, literal)
    }
    return consts
}

const keyOf = (ctx: RuleContext, key: Node): string | undefined => {
    const kind = ctx.kind(key)
    if (kind === 'property_identifier') return ctx.text(key)
    if (kind === 'string') return literalOf(ctx, key)
    return undefined
}

type OptionEntry = { key: string; node: Node; value?: Node }

/** The options literal's own members; spread elements are skipped. */
const optionEntries = (ctx: RuleContext, options: Node): OptionEntry[] => {
    const entries: OptionEntry[] = []
    for (const member of ctx.namedChildren(options)) {
        const kind = ctx.kind(member)
        const parts = ctx.namedChildren(member)
        if (kind === 'pair') {
            const [key, value] = parts
            const name = key === undefined ? undefined : keyOf(ctx, key)
            if (name !== undefined)
                entries.push({ key: name, node: member, value })
        } else if (kind === 'shorthand_property_identifier') {
            const name = ctx.text(member)
            if (name !== undefined)
                entries.push({ key: name, node: member, value: member })
        } else if (kind === 'method_definition') {
            const key = parts[0]
            const name = key === undefined ? undefined : keyOf(ctx, key)
            if (name !== undefined) entries.push({ key: name, node: member })
        }
    }
    return entries
}

const resolve = (
    ctx: RuleContext,
    consts: Map<string, string>,
    value: Node | undefined,
): string | undefined => {
    if (value === undefined) return undefined
    if (ctx.kind(value) === 'identifier') {
        const id = ctx.text(value)
        return id === undefined ? undefined : consts.get(id)
    }
    return literalOf(ctx, value)
}

const isFixtureOf = (raw: string | undefined, version: number): boolean => {
    if (raw === undefined) return false
    try {
        const parsed = JSON.parse(raw) as unknown
        return (
            typeof parsed === 'object' &&
            parsed !== null &&
            'state' in parsed &&
            (parsed as { version?: unknown }).version === version
        )
    } catch {
        return false
    }
}

export default defineRule({
    id: 'pera/store-migration-fixtures',
    severity: 'error',
    card: {
        message:
            'a persisted store lacks the fixtures or migrate that keep its stored state readable',
        remediation:
            'Add `__fixtures__/<store name>/v<N>.json` beside the store for the version it writes (and one for each older version back to the oldest released one, with no gap), a `migrate` once an older fixture exists, and import every fixture in `__tests__/<store name>.migration.spec.ts`, checking each with `expectStoreFixture` from `@perawallet/wallet-core-shared/test-utils` against the whole state it should migrate to (not merely one that differs from the defaults). A fixture is the `{ "state": …, "version": N }` blob the store wrote, hand-written as JSON. State a reset loses nothing of (refetched or rebuilt on demand) sets `isCache: true` in the persist options instead.',
        examples: {
            bad: "guardedPersist(initializer, { name: 'notes-store', version: 2, storage }) // no v2.json, no migrate",
            good: "guardedPersist(initializer, { name: 'notes-store', version: 2, migrate, storage }) // v1.json and v2.json, imported by notes-store.migration.spec.ts",
        },
    },
    gates: productionSource({
        fileContains: ['guardedPersist'],
        pathNotMatches: [...TEST_SUPPORT],
    }),
    query: CALL_QUERY,
    check(ctx, m) {
        const call = m.call
        const args = m.args
        if (call === undefined || args === undefined) return

        const options = ctx.namedChildren(args)[1]
        if (options === undefined || ctx.kind(options) !== 'object') {
            ctx.report(call, UNRESOLVED('options'))
            return
        }
        const entries = optionEntries(ctx, options)
        const find = (key: string) => entries.find(entry => entry.key === key)
        const consts = fileConsts(ctx)

        const cache = find('isCache')
        if (
            cache !== undefined &&
            resolve(ctx, consts, cache.value) === 'true'
        ) {
            return
        }

        const nameEntry = find('name')
        const name = resolve(ctx, consts, nameEntry?.value)
        if (nameEntry === undefined || name === undefined) {
            ctx.report(nameEntry?.node ?? options, UNRESOLVED('name'))
            return
        }

        const versionEntry = find('version')
        let version = 0
        if (versionEntry !== undefined) {
            const literal = resolve(ctx, consts, versionEntry.value)
            const parsed = literal === undefined ? NaN : Number(literal)
            if (!Number.isInteger(parsed) || parsed < 0) {
                ctx.report(versionEntry.node, UNRESOLVED('version'))
                return
            }
            version = parsed
        }
        const versionAt = versionEntry?.node ?? options
        const hasMigrate = find('migrate') !== undefined

        const override = FIXTURE_LOCATION_OVERRIDES[name]
        const dir = dirOf(ctx.filePath)
        const fixtureDir = `${dir}/__fixtures__/${name}`
        const fixturePath = (k: number): string => `${fixtureDir}/v${k}.json`
        const specPath =
            override?.spec ?? `${dir}/__tests__/${name}.migration.spec.ts`

        const present: number[] = []
        if (override === undefined) {
            for (let k = 0; k <= version; k++) {
                if (ctx.fileExists(fixturePath(k))) present.push(k)
            }
        } else {
            const source = ctx.readFile(override.fixtures) ?? ''
            const versions = new Set(
                [...source.matchAll(/\bversion:\s*(\d+)/g)].map(hit =>
                    Number(hit[1]),
                ),
            )
            for (let k = 0; k <= version; k++) {
                if (versions.has(k)) present.push(k)
            }
        }
        const where = override?.fixtures ?? fixtureDir

        if (!present.includes(version)) {
            ctx.report(
                versionAt,
                `store "${name}" writes version ${version} but has no fixture of that format: add ${override === undefined ? fixturePath(version) : `a version ${version} payload to ${where}`}`,
            )
        }
        const lowest = present[0]
        if (lowest !== undefined) {
            for (let k = lowest; k < version; k++) {
                if (present.includes(k)) continue
                ctx.report(
                    versionAt,
                    `store "${name}" has no fixture for version ${k}, between its oldest (v${lowest}) and current (v${version})`,
                )
            }
            if (lowest < version && !hasMigrate) {
                ctx.report(
                    versionAt,
                    `store "${name}" keeps fixtures from v${lowest} but has no migrate: a stored v${lowest} blob is quarantined and the store resets`,
                )
            }
        }

        if (override === undefined) {
            for (const k of present) {
                if (!isFixtureOf(ctx.readFile(fixturePath(k)), k)) {
                    ctx.report(
                        versionAt,
                        `${fixturePath(k)} must hold { "state": …, "version": ${k} }`,
                    )
                }
            }
        }

        const specText = ctx.readFile(specPath)
        const specAt = nameEntry.node
        if (specText === undefined) {
            ctx.report(
                specAt,
                `store "${name}" has no migration spec at ${specPath}`,
            )
        } else if (override === undefined) {
            for (const k of present) {
                if (!specText.includes(`__fixtures__/${name}/v${k}.json`)) {
                    ctx.report(
                        specAt,
                        `${specPath} does not import the v${k} fixture`,
                    )
                }
            }
            // Calling hydrateStoreFixture alone lets a spec settle for "differs from
            // the defaults", which a migrate that drops or mis-maps a field passes.
            if (!specText.includes('expectStoreFixture(')) {
                ctx.report(
                    specAt,
                    `${specPath} never checks its fixtures with expectStoreFixture against the state each should migrate to`,
                )
            }
        }
    },
})
