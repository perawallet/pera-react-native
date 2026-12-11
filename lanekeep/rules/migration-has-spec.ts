/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { defineRule } from 'lanekeep'
import {
    IMPORT_SOURCES_QUERY,
    importSourceOf,
} from '../shared/import-sources.js'
import {
    SPEC_REQUIRED_DIRS,
    SQL_MIGRATION_INDEX,
    SQL_MIGRATIONS_WITHOUT_SPEC,
    SQL_TAG,
    isColocatedSpec,
    isSpecFile,
    isSpecRequiredSource,
    specImportTarget,
    sqlTagOfImport,
} from '../shared/migration-specs.js'

const FILE_QUERY = '(program) @file'
const LITERAL_QUERY = '(string (string_fragment) @literal)'

const SQL_SPEC_DIR = 'packages/database/src/'

const stemOf = (path: string): string => path.replace(/\.tsx?$/, '')

// Split rather than match the braces with one regex: a repeated `type X,` group backtracks exponentially.
const isTypeOnlyImport = (text: string): boolean => {
    if (/^(import|export)\s+type[\s{]/.test(text)) return true
    const braces = /^(import|export)\s*\{([^}]*)\}/.exec(text)
    if (!braces) return false
    const names = braces[2]
        .split(',')
        .map(name => name.trim())
        .filter(name => name !== '')
    return (
        names.length > 0 &&
        names.every(name => /^type\s+[\w$]+(\s+as\s+[\w$]+)?$/.test(name))
    )
}

export default defineRule({
    id: 'pera/migration-has-spec',
    severity: 'error',
    card: {
        message:
            'a migration has no spec: its file is imported by no colocated spec, or its SQL tag is named by no database spec',
        remediation:
            'Add `__tests__/<name>.spec.ts` beside the file, in a `__tests__` folder at or below its directory, and import the file from it (a type-only import or a `vi.mock` does not count). A SQL migration needs a spec under `packages/database/src/**/__tests__/` that names its tag, e.g. `0029_add_x`; the baseline `SQL_MIGRATIONS_WITHOUT_SPEC` only shrinks, so remove an entry once its spec exists.',
        examples: {
            bad: 'extensions/provider/src/keystore/migrations/xhdRoot.ts with no spec that imports it',
            good: 'extensions/provider/src/keystore/migrations/__tests__/xhdRoot.spec.ts imports ../xhdRoot',
        },
    },
    gates: {
        pathMatches: [
            ...SPEC_REQUIRED_DIRS.map(dir => `**/${dir}/**`),
            `**/${SQL_MIGRATION_INDEX}`,
            '**/packages/database/src/**/__tests__/**',
        ],
        pathNotMatches: [
            '**/__fixtures__/**',
            '**/__tools__/**',
            '**/__mocks__/**',
            '**/*.d.ts',
        ],
    },
    query: `${FILE_QUERY}\n${IMPORT_SOURCES_QUERY}\n${LITERAL_QUERY}`,
    check(ctx, m) {
        const path = ctx.filePath

        if (m.file !== undefined) {
            if (isSpecRequiredSource(path)) {
                ctx.emitFact({ kind: 'migration-source', path })
            }
            return
        }

        if (m.literal !== undefined) {
            if (!isSpecFile(path) || !path.includes(SQL_SPEC_DIR)) return
            const text = ctx.text(m.literal)
            if (text !== undefined && SQL_TAG.test(text)) {
                ctx.emitFact({ kind: 'sql-tag-in-spec', tag: text })
            }
            return
        }

        const source = importSourceOf(ctx, m)
        if (source === undefined) return
        const { specifier, site } = source

        if (path.endsWith(SQL_MIGRATION_INDEX)) {
            const tag = sqlTagOfImport(specifier)
            const at = ctx.loc(site)
            if (tag !== undefined && at !== undefined) {
                ctx.emitFact({
                    kind: 'sql-migration',
                    tag,
                    line: at.line,
                    column: at.column,
                })
            }
            return
        }

        if (!isSpecFile(path) || !specifier.startsWith('.')) return
        const text = ctx.text(site) ?? ''
        if (isTypeOnlyImport(text) || text.startsWith('require')) return
        ctx.emitFact({
            kind: 'spec-import',
            specPath: path,
            target: specImportTarget(path, specifier),
        })
    },
    reduce(ctx) {
        const imports = ctx.facts('spec-import').map(fact => ({
            specPath: String(fact.specPath),
            target: String(fact.target),
        }))

        for (const fact of ctx.facts('migration-source')) {
            const path = String(fact.path)
            const stem = stemOf(path)
            const isCovered = imports.some(
                spec =>
                    spec.target === stem &&
                    isColocatedSpec(spec.specPath, path),
            )
            if (isCovered) continue
            const name = (stem.split('/').pop() ?? stem).replace(
                /\.[a-z]+$/,
                '',
            )
            ctx.report(
                { file: path, line: 1, column: 1 },
                `\`${path}\` has no colocated spec that imports it: add \`__tests__/${name}.spec.ts\` beside it`,
            )
        }

        const named = new Set(
            ctx.facts('sql-tag-in-spec').map(fact => String(fact.tag)),
        )
        const baselined: ReadonlySet<string> = new Set(
            SQL_MIGRATIONS_WITHOUT_SPEC,
        )
        for (const fact of ctx.facts('sql-migration')) {
            const tag = String(fact.tag)
            const at = {
                file: String(fact.file),
                line: Number(fact.line),
                column: Number(fact.column),
            }
            const hasSpec = named.has(tag)
            if (!hasSpec && !baselined.has(tag)) {
                ctx.report(
                    at,
                    `SQL migration \`${tag}\` has no spec that names it: add one under ${SQL_SPEC_DIR}**/__tests__/ that applies it`,
                )
            } else if (hasSpec && baselined.has(tag)) {
                ctx.report(
                    at,
                    `\`${tag}\` now has a spec: remove it from SQL_MIGRATIONS_WITHOUT_SPEC in lanekeep/shared/migration-specs.ts`,
                )
            }
        }
    },
})
