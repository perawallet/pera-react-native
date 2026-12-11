/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { describe, expect, it } from 'vitest'
import {
    SPEC_REQUIRED_DIRS,
    SQL_MIGRATIONS_WITHOUT_SPEC,
    isColocatedSpec,
    isSpecRequiredSource,
    specImportTarget,
    sqlTagOfImport,
} from '../shared/migration-specs.js'
import { createRunner, withScratch, type Violation } from './helpers.js'

const RULE = 'lanekeep/rules/migration-has-spec.ts'

const MIGRATE = 'packages/migrate/src'
const KEYSTORE = 'extensions/provider/src/keystore/migrations'
const SQL = 'packages/database/src'

const check = async (files: Record<string, string>): Promise<string[]> =>
    withScratch(files, async dir => {
        const runner = await createRunner(RULE, `${dir}/**/*.{ts,tsx}`)
        try {
            const violations: Violation[] = await runner.run()
            return violations.map(
                v => `${v.file.slice(dir.length + 1)}:${v.line}`,
            )
        } finally {
            await runner.dispose()
        }
    })

const source = 'export const run = () => 1\n'

describe('pera/migration-has-spec', () => {
    it('passes a source a colocated spec imports, however the spec reaches it', async () => {
        const found = await check({
            [`${MIGRATE}/ok/a.ts`]: source,
            [`${MIGRATE}/ok/__tests__/a.spec.ts`]:
                "import { run } from '../a'\n",
            [`${MIGRATE}/ok/c.ts`]: source,
            [`${MIGRATE}/ok/__tests__/deep/c.spec.ts`]:
                "import { run } from '../../c'\n",
            [`${MIGRATE}/ok/d.ts`]: source,
            [`${MIGRATE}/ok/__tests__/d.spec.ts`]:
                "const d = await import('../d.js')\n",
            [`${KEYSTORE}/preflight/0001-step.ts`]: source,
            [`${KEYSTORE}/preflight/__tests__/step.spec.tsx`]:
                "import { run } from '../0001-step'\n",
        })

        expect(found).toEqual([])
    })

    it('owes nothing for barrels, type files, declarations, fixtures, tools, mocks or code outside the migration folders', async () => {
        const found = await check({
            [`${MIGRATE}/ok/index.ts`]: "export * from './a'\n",
            [`${MIGRATE}/ok/types.ts`]: 'export type T = string\n',
            [`${MIGRATE}/ok/shapes.d.ts`]: 'export type S = string\n',
            [`${MIGRATE}/ok/__fixtures__/f.ts`]: source,
            [`${MIGRATE}/ok/__tools__/t.ts`]: source,
            [`${MIGRATE}/ok/__mocks__/m.ts`]: source,
            [`${MIGRATE}/ok/__tests__/helper.ts`]: source,
            'packages/other/src/unrelated.ts': source,
        })

        expect(found).toEqual([])
    })

    it('reports a source with no spec, one only mocked or type-imported, and one whose spec sits in a parent directory', async () => {
        const found = await check({
            [`${MIGRATE}/bad/none.ts`]: source,
            [`${MIGRATE}/bad/mocked.ts`]: source,
            [`${MIGRATE}/bad/__tests__/mocked.spec.ts`]:
                "vi.mock('../mocked')\n",
            [`${MIGRATE}/bad/typeonly.ts`]: source,
            [`${MIGRATE}/bad/__tests__/typeonly.spec.ts`]:
                "import type { T } from '../typeonly'\n",
            [`${MIGRATE}/bad/inlinetype.ts`]: source,
            [`${MIGRATE}/bad/__tests__/inlinetype.spec.ts`]:
                "import { type T, type U as V } from '../inlinetype'\n",
            [`${MIGRATE}/bad/sub/parent.ts`]: source,
            [`${MIGRATE}/bad/__tests__/parent.spec.ts`]:
                "import { run } from '../sub/parent'\n",
        })

        expect(found).toEqual([
            `${MIGRATE}/bad/inlinetype.ts:1`,
            `${MIGRATE}/bad/mocked.ts:1`,
            `${MIGRATE}/bad/none.ts:1`,
            `${MIGRATE}/bad/sub/parent.ts:1`,
            `${MIGRATE}/bad/typeonly.ts:1`,
        ])
    })

    it('names the file and where its spec goes', async () => {
        const messages = await withScratch(
            { [`${MIGRATE}/bad/none.ts`]: source },
            async dir => {
                const runner = await createRunner(RULE, `${dir}/**/*.{ts,tsx}`)
                try {
                    return (await runner.run()).map(v => v.message)
                } finally {
                    await runner.dispose()
                }
            },
        )

        expect(messages).toEqual([
            expect.stringContaining(
                `${MIGRATE}/bad/none.ts\` has no colocated spec that imports it: add \`__tests__/none.spec.ts\` beside it`,
            ),
        ])
    })

    it('passes a SQL migration a database spec names, and reports an unspecced one and a baselined one that gained a spec', async () => {
        const found = await check({
            [`${SQL}/migrations/index.ts`]: [
                "import m100 from './0100_demo.sql?raw'",
                "import m101 from './0101_x.sql?raw'",
                "import m1 from './0001_add_balance_impacts.sql?raw'",
                "import m2 from './0002_add_close_amount.sql?raw'",
                '',
            ].join('\n'),
            [`${SQL}/__tests__/demo.spec.ts`]:
                "const tags = ['0100_demo', '0001_add_balance_impacts']\n",
        })

        expect(found).toEqual([
            `${SQL}/migrations/index.ts:2`,
            `${SQL}/migrations/index.ts:3`,
        ])
    })
})

describe('migration spec helpers', () => {
    it('limits the baseline to tags in the SQL tag shape, each listed once', () => {
        expect(new Set(SQL_MIGRATIONS_WITHOUT_SPEC).size).toBe(
            SQL_MIGRATIONS_WITHOUT_SPEC.length,
        )
        for (const tag of SQL_MIGRATIONS_WITHOUT_SPEC) {
            expect(tag).toMatch(/^\d{4}_[a-z0-9_]+$/)
        }
    })

    it('finds the tag of a raw SQL import and nothing else', () => {
        expect(sqlTagOfImport('./0028_asset_prices.sql?raw')).toBe(
            '0028_asset_prices',
        )
        expect(sqlTagOfImport('./0028_asset_prices.sql')).toBeUndefined()
        expect(sqlTagOfImport('../0028_asset_prices.sql?raw')).toBeUndefined()
    })

    it('resolves a spec import to the module it reaches', () => {
        expect(specImportTarget('a/b/__tests__/x.spec.ts', '../x.js')).toBe(
            'a/b/x',
        )
        expect(specImportTarget('a/b/__tests__/x.spec.ts', '../../y')).toBe(
            'a/y',
        )
    })

    it('accepts a spec at or below the source directory inside a __tests__ folder only', () => {
        const source = 'a/b/x.ts'

        expect(isColocatedSpec('a/b/__tests__/x.spec.ts', source)).toBe(true)
        expect(isColocatedSpec('a/b/c/__tests__/x.spec.ts', source)).toBe(true)
        expect(isColocatedSpec('a/__tests__/x.spec.ts', source)).toBe(false)
        expect(isColocatedSpec('a/b/x.spec.ts', source)).toBe(false)
    })

    it('treats only shipped TypeScript under a required directory as owed a spec', () => {
        const dir = SPEC_REQUIRED_DIRS[0] ?? ''

        expect(isSpecRequiredSource(`${dir}/x.ts`)).toBe(true)
        expect(isSpecRequiredSource(`${dir}/__tests__/x.ts`)).toBe(false)
        expect(isSpecRequiredSource(`${dir}/x.spec.ts`)).toBe(false)
        expect(isSpecRequiredSource(`${dir}/index.ts`)).toBe(false)
        expect(isSpecRequiredSource('packages/other/src/x.ts')).toBe(false)
    })
})
