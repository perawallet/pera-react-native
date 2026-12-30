/*
 Copyright 2022-2026 Pera Wallet, LDA
 Licensed under the Apache License, Version 2.0 (the "License");
 you may not use this file except in compliance with the License.
 You may obtain a copy of the License at http://www.apache.org/licenses/LICENSE-2.0
 Unless required by applicable law or agreed to in writing, software
 distributed under the License is distributed on an "AS IS" BASIS,
 WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 See the License for the specific language governing permissions and
 limitations under the License
 */

import { describe, expect, it } from 'vitest'
import { Decimal } from 'decimal.js'

import { assetRefOf, readTransferBody, transferBodyOf } from '../transaction'
import { fixtureScope, FIXTURE_TOKEN_ID } from '../chain'
import { fixtureReviewerAdapter } from '../signing/reviewer'
import { fixtureTransferAdapter } from '../transactions/transfer'

describe('fixture transfer body', () => {
    it('reads back the recipient, asset and amount it was written with', () => {
        const body = transferBodyOf('fxabc', 'token-1', '400')

        expect(body).toBe('to:fxabc?asset=token-1&amount=400')
        expect(readTransferBody(body)).toEqual({
            to: 'fxabc',
            assetId: 'token-1',
            amount: '400',
        })
    })

    it('reads a body that only names the recipient', () => {
        expect(readTransferBody('to:fxabc')).toEqual({ to: 'fxabc' })
    })

    it('is undefined for a body that is not a transfer', () => {
        expect(readTransferBody('call:approve')).toBeUndefined()
    })

    it('still names the recipient to review on a transfer that says how much', async () => {
        const recipient = `fx${'c'.repeat(40)}`
        const [built] = await fixtureTransferAdapter.build(
            {
                kind: 'transfer',
                from: `fx${'a'.repeat(40)}`,
                to: recipient,
                assetRef: assetRefOf(FIXTURE_TOKEN_ID),
                amount: new Decimal(400),
            },
            { scope: fixtureScope() },
        )

        const native = fixtureReviewerAdapter.toTransactionNative(built)

        expect(fixtureReviewerAdapter.reviewedAddresses(native!)).toEqual([
            { address: recipient, role: 'recipient' },
        ])
    })
})
