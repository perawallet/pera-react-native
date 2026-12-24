/*
 * Copyright (c) Pera Wallet. All rights reserved.
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { REPO_ROOT, locations, runRule } from './helpers.js'

const RULE = 'lanekeep/rules/submission-seam.ts'
const FIXTURES = 'lanekeep/__tests__/fixtures/submission-seam/**/*.ts'

describe('pera/submission-seam', () => {
    it('reports every submit outside a chain package, and no mention in a comment or string', async () => {
        const found = await runRule(RULE, FIXTURES)

        expect(locations(found).sort()).toEqual([
            'submitContract.ts:2',
            'submitExtension.ts:2',
            'submitLeaks.ts:2',
            'submitLeaks.ts:4',
            'submitLeaks.ts:5',
            'submitLeaks.ts:6',
            'submitShared.ts:2',
        ])
    })

    it('guards owners that still hold the real submit calls', () => {
        const read = (path: string) =>
            readFileSync(join(REPO_ROOT, path), 'utf8')

        expect(
            read(
                'packages/chain-algorand/src/signing/submission/submitRawSignedTransactionGroup.ts',
            ),
        ).toMatch(/\.sendRawTransaction\(/)
        expect(
            read(
                'packages/chain-ethereum/src/blockchain/utils/createEvmClient.ts',
            ),
        ).toMatch(/eth_sendRawTransaction/)
    })
})
