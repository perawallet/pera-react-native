/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
    REPO_ROOT,
    createRunner,
    locations,
    runRule,
    withScratch,
} from './helpers.js'

const RULE = 'lanekeep/rules/store-migration-fixtures.ts'
const FIXTURES = 'lanekeep/__tests__/fixtures/store-migrations/*.ts'

const store = (version: number): string =>
    [
        "import { create } from 'zustand'",
        "import { guardedPersist } from '@perawallet/wallet-core-shared'",
        '',
        "const STORE_NAME = 'demo-store'",
        `const STORE_VERSION = ${version}`,
        '',
        'const migrate = (state: unknown) => state as { n: number }',
        '',
        'export const useDemoStore = create<{ n: number }>()(',
        '    guardedPersist(() => ({ n: 0 }), {',
        '        name: STORE_NAME,',
        '        version: STORE_VERSION,',
        '        migrate,',
        '    }),',
        ')',
        '',
        'export const createDemoStore = () =>',
        '    create<{ n: number }>()(',
        '        guardedPersist(() => ({ n: 0 }), {',
        '            name: STORE_NAME,',
        '            version: STORE_VERSION,',
        '            migrate,',
        '        }),',
        '    )',
        '',
    ].join('\n')

const fixture = (version: number): string =>
    `${JSON.stringify({ state: { n: version }, version })}\n`

type SpecCheck = 'expected' | 'not-defaults' | 'none'

const SPEC_CHECKS: Record<SpecCheck, string> = {
    expected: 'expectStoreFixture({ fixture: v1, expected: v1.state })\n',
    'not-defaults': [
        'const { persisted, defaults } = hydrateStoreFixture({ fixture: v1 })',
        'expect(persisted).not.toEqual(defaults)',
        '',
    ].join('\n'),
    none: '',
}

const spec = (versions: number[], check: SpecCheck = 'expected'): string =>
    versions
        .map(k => `import v${k} from '../__fixtures__/demo-store/v${k}.json'\n`)
        .join('') + SPEC_CHECKS[check]

const DIR = 'packages/demo/src/store'

const write = async (
    root: string,
    path: string,
    content: string,
): Promise<void> => {
    const abs = join(REPO_ROOT, root, path)
    await mkdir(dirname(abs), { recursive: true })
    await writeFile(abs, content)
}

describe('pera/store-migration-fixtures', () => {
    it('reports exactly the durable stores missing a fixture, a migrate or a spec', async () => {
        const found = await runRule(RULE, FIXTURES)

        // The cache store is clean. A store's migration spec can't live beside
        // these fixtures (vitest would collect it), so each durable store also
        // reports the missing spec, on its `name` line.
        expect(locations(found).sort()).toEqual([
            'migration-gap.ts:12',
            'migration-gap.ts:13',
            'migration-mislabelled.ts:10',
            'migration-mislabelled.ts:11',
            'migration-no-migrate.ts:10',
            'migration-no-migrate.ts:11',
            'migration-unresolved.ts:11',
            'migration-unversioned.ts:10',
            'migration-unversioned.ts:9',
        ])
    })

    it('says what is missing for each store', async () => {
        const found = await runRule(RULE, FIXTURES)

        const messages = found.map(v => v.message)
        expect(messages).toEqual(
            expect.arrayContaining([
                expect.stringContaining(
                    'store "no-migrate-store" keeps fixtures from v1 but has no migrate',
                ),
                expect.stringContaining(
                    'store "gap-store" has no fixture for version 2, between its oldest (v1) and current (v3)',
                ),
                expect.stringContaining(
                    'store "unversioned-store" writes version 0 but has no fixture of that format',
                ),
                expect.stringContaining(
                    'v1.json must hold { "state": …, "version": 1 }',
                ),
                expect.stringContaining(
                    "cannot read this store's name statically",
                ),
            ]),
        )
        expect(
            messages.filter(
                m => !m.includes('store "') && !m.includes('v1.json'),
            ),
        ).toEqual([
            "cannot read this store's name statically: use a literal or a const declared in this file",
        ])
    })

    it('fails a version bump until its fixture and spec import exist, on a warm cache', async () => {
        await withScratch({}, async scratch => {
            const base = `${scratch}/${DIR}`
            await write(scratch, `${DIR}/store.ts`, store(2))
            await write(
                scratch,
                `${DIR}/__fixtures__/demo-store/v1.json`,
                fixture(1),
            )
            await write(
                scratch,
                `${DIR}/__fixtures__/demo-store/v2.json`,
                fixture(2),
            )
            await write(
                scratch,
                `${DIR}/__tests__/demo-store.migration.spec.ts`,
                spec([1, 2]),
            )
            const runner = await createRunner(RULE, `${base}/store.ts`)
            try {
                // Two calls share one name and are checked against one fixture set.
                expect(await runner.run()).toEqual([])

                await write(scratch, `${DIR}/store.ts`, store(3))
                const bumped = await runner.run()
                expect(bumped.map(v => v.message)).toEqual([
                    expect.stringContaining(
                        'store "demo-store" writes version 3 but has no fixture of that format',
                    ),
                    expect.stringContaining(
                        'store "demo-store" writes version 3 but has no fixture of that format',
                    ),
                ])

                await write(
                    scratch,
                    `${DIR}/__fixtures__/demo-store/v3.json`,
                    fixture(3),
                )
                expect((await runner.run()).map(v => v.message)).toEqual([
                    expect.stringContaining('does not import the v3 fixture'),
                    expect.stringContaining('does not import the v3 fixture'),
                ])

                await write(
                    scratch,
                    `${DIR}/__tests__/demo-store.migration.spec.ts`,
                    spec([1, 2, 3]),
                )
                expect(await runner.run()).toEqual([])

                await write(
                    scratch,
                    `${DIR}/__tests__/demo-store.migration.spec.ts`,
                    spec([1, 2, 3], 'none'),
                )
                expect((await runner.run()).map(v => v.message)).toEqual([
                    expect.stringContaining('never checks its fixtures'),
                    expect.stringContaining('never checks its fixtures'),
                ])

                await write(
                    scratch,
                    `${DIR}/__tests__/demo-store.migration.spec.ts`,
                    spec([1, 2, 3], 'not-defaults'),
                )
                expect((await runner.run()).map(v => v.message)).toEqual([
                    expect.stringContaining('never checks its fixtures'),
                    expect.stringContaining('never checks its fixtures'),
                ])
            } finally {
                await runner.dispose()
            }
        })
        // Six rule runs across a re-created scratch tree; the default 5s is too tight under full-suite load.
    }, 30_000)
})
