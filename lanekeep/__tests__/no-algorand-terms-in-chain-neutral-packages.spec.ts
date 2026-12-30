/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { describe, expect, it } from 'vitest'
import { CHAIN_NEUTRAL_PACKAGES } from '../rules/no-algorand-terms-in-chain-neutral-packages.js'
import { locations, runRule, withScratch } from './helpers.js'

const RULE = 'lanekeep/rules/no-algorand-terms-in-chain-neutral-packages.ts'
const FIXTURES =
    'lanekeep/__tests__/fixtures/packages/*/src/**/{algorand-terms.*,wireFormat,utils}.ts'

const CHECKED = [
    'accounts',
    'app-integrity',
    'assets',
    'background',
    'backup',
    'banners',
    'chain-shared',
    'config',
    'conformance-core',
    'connections',
    'currencies',
    'device',
    'discover',
    'hardware-wallet',
    'ledger',
    'migrate',
    'names',
    'projects',
    'remote-config',
    'search',
    'security',
    'settings',
    'signing',
    'staking',
    'swaps',
    'transactions',
]

describe('pera/no-algorand-terms-in-chain-neutral-packages', () => {
    it('reports each term in imports, identifiers, comments, strings and templates', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            locations(
                found.filter(v => v.file.endsWith('algorand-terms.bad.ts')),
            ),
        ).toEqual([
            'algorand-terms.bad.ts:1',
            'algorand-terms.bad.ts:2',
            'algorand-terms.bad.ts:4',
            'algorand-terms.bad.ts:5',
            'algorand-terms.bad.ts:5',
            'algorand-terms.bad.ts:7',
            'algorand-terms.bad.ts:9',
            'algorand-terms.bad.ts:11',
            'algorand-terms.bad.ts:15',
            'algorand-terms.bad.ts:17',
        ])
    })

    it('reports the device package', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            locations(
                found.filter(v => v.file.endsWith('algorand-terms.device.ts')),
            ),
        ).toEqual(['algorand-terms.device.ts:2'])
    })

    it('leaves a compound that only contains Networks alone', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            found.filter(
                v => v.file.endsWith('algorand-terms.bad.ts') && v.line === 13,
            ),
        ).toEqual([])
    })

    it('allows the wire-format file', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(found.filter(v => v.file.endsWith('wireFormat.ts'))).toEqual([])
    })

    it('leaves packages outside the chain-neutral list alone', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            found.filter(v => v.file.endsWith('algorand-terms.outside.ts')),
        ).toEqual([])
    })

    it('reports each chain word in a name, key, member or literal of the code-checked packages, and not in comments', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            locations(
                found.filter(v => v.file.endsWith('algorand-terms.code.ts')),
            ),
        ).toEqual(
            [
                2, 3, 4, 5, 6, 8, 9, 10, 11, 12, 13, 16, 17, 18, 19, 20, 21, 22,
            ].map(line => `algorand-terms.code.ts:${line}`),
        )
    })

    it('checks comments only in backup, conformance-core, device and migrate', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            locations(
                found.filter(v => v.file.endsWith('algorand-terms.prose.ts')),
            ),
        ).toEqual([2, 5, 6].map(line => `algorand-terms.prose.ts:${line}`))
    })

    it('reports a chain word in a conformance-core comment', async () => {
        const found = await withScratch(
            {
                'packages/conformance-core/src/note.ts':
                    '// read back through algod\nexport const note = 1\n',
            },
            dir => runRule(RULE, `${dir}/packages/*/src/**/*.ts`),
        )

        expect(locations(found)).toEqual(['note.ts:1'])
    })

    it('excuses a listed file only for the words listed against it', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(
            locations(found.filter(v => v.file.endsWith('utils.ts'))),
        ).toEqual(['utils.ts:3'])
    })

    it('lets a URL or a generated table name a chain, and nothing else', async () => {
        const found = await withScratch(
            {
                'packages/config/src/main.ts': [
                    "export const supportUrl = 'https://algorand.co/ecosystem'",
                    "export const homeChain = 'algorand'",
                    'export const algodHost = 1',
                    '',
                ].join('\n'),
                'packages/config/src/table.generated.ts':
                    "export const algorand = 'algorand'\n",
            },
            dir => runRule(RULE, `${dir}/packages/*/src/**/*.ts`),
        )

        expect(locations(found)).toEqual(['main.ts:2', 'main.ts:3'])
    })

    it('checks every chain-neutral package', async () => {
        expect([...CHAIN_NEUTRAL_PACKAGES].sort()).toEqual(CHECKED)

        const files = Object.fromEntries(
            CHECKED.map(name => [
                `packages/${name}/src/bad.ts`,
                'export const rekeyedTo = null\n',
            ]),
        )
        const found = await withScratch(files, dir =>
            runRule(RULE, `${dir}/packages/*/src/**/*.ts`),
        )

        expect(
            found.map(v => v.file.split('/packages/')[1]?.split('/')[0]).sort(),
        ).toEqual(CHECKED)
    })

    it('finds nothing in the chain-neutral packages', async () => {
        const found = await runRule(
            RULE,
            `packages/{${CHAIN_NEUTRAL_PACKAGES.join(',')}}/src/**/*.{ts,tsx}`,
        )

        expect(found).toEqual([])
    })
})
