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

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { screen } from '@testing-library/react'
import { http, HttpResponse } from 'msw'
import type { AlgorandTransactionView } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { server } from '@test-utils/msw-server'
import { render } from '@test-utils/render'
import {
    resetTestDatabase,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { TxTypeDetails } from '@modules/algorand/components/transaction-details/TransactionPreview/TxTypeDetails'

const ASSET_ID = 4321
const transfer = {
    sender: 'SENDER',
    fee: 1000n,
    txType: 'axfer',
    assetTransferTransaction: {
        receiver: 'RECEIVER',
        amount: 5_000_000n,
        assetId: BigInt(ASSET_ID),
    },
} as unknown as AlgorandTransactionView

const down = () => HttpResponse.json({}, { status: 400 })

describe('Flow: Algorand transfer preview', () => {
    beforeAll(setupTestDatabase)
    afterAll(teardownTestDatabase)
    beforeEach(async () => {
        await resetTestDatabase()
        server.use(http.get(/assets/, down), http.post(/assets/, down))
    })

    it('shows no figure when the asset cannot be read', async () => {
        render(<TxTypeDetails tx={transfer} />)

        expect(await screen.findByText(/---/)).toBeTruthy()
        expect(screen.queryByText(/5,000,000|5\.00/)).toBeNull()
    })

    it("shows the amount in the asset's own decimals", async () => {
        server.use(
            http.get(`*/v2/assets/${ASSET_ID}`, () =>
                HttpResponse.json({
                    'current-round': 1,
                    asset: {
                        index: ASSET_ID,
                        params: {
                            creator: 'CREATOR',
                            decimals: 5,
                            name: 'Test',
                            total: 1_000_000_000,
                            'unit-name': 'TST',
                        },
                    },
                }),
            ),
        )

        render(<TxTypeDetails tx={transfer} />)

        expect(await screen.findByText(/50\.00/)).toBeTruthy()
    })
})
