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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getHistoryWriteCount } from '@perawallet/wallet-core-transactions'
import { backfillMissingCloseAmounts } from '../close-amount-backfill'
import { backfillSwapAssetFacts } from '../swap-asset-facts-backfill'
import { refreshOpenSwapLegs } from '../swap-leg-status-refresh'
import { healAlgorandCachedRows } from '../index'

vi.mock('@perawallet/wallet-core-transactions', () => ({
    getHistoryWriteCount: vi.fn(),
}))
vi.mock('../chain-data', () => ({}))
vi.mock('../close-amount-backfill', () => ({
    backfillMissingCloseAmounts: vi.fn(),
}))
vi.mock('../swap-asset-facts-backfill', () => ({
    backfillSwapAssetFacts: vi.fn(),
}))
vi.mock('../swap-leg-status-refresh', () => ({ refreshOpenSwapLegs: vi.fn() }))

const repairs = [
    backfillMissingCloseAmounts,
    backfillSwapAssetFacts,
    refreshOpenSwapLegs,
].map(repair => vi.mocked(repair))

const heal = (accountAddress: string) =>
    healAlgorandCachedRows({
        scope: { chainId: 'algorand', networkId: 'mainnet' },
        accountAddress,
    })

const expectRuns = (count: number) =>
    repairs.forEach(repair => expect(repair).toHaveBeenCalledTimes(count))

describe('healAlgorandCachedRows', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        repairs.forEach(repair => repair.mockResolvedValue(true))
        vi.mocked(getHistoryWriteCount).mockReturnValue(0)
    })

    it('reads an account with nothing to repair again only once a row changed', async () => {
        await heal('SETTLED')
        await heal('SETTLED')
        expectRuns(1)

        vi.mocked(getHistoryWriteCount).mockReturnValue(1)
        await heal('SETTLED')
        expectRuns(2)
    })

    it.each([0, 1, 2])(
        'keeps reading while repair %i has rows left',
        async index => {
            const address = `OPEN-${index}`
            repairs[index]!.mockResolvedValueOnce(false)

            await heal(address)
            await heal(address)
            expectRuns(2)

            await heal(address)
            expectRuns(2)
        },
    )

    it('reads again for a row stored while the repairs ran', async () => {
        repairs[0]!.mockImplementationOnce(async () => {
            vi.mocked(getHistoryWriteCount).mockReturnValue(1)
            return true
        })

        await heal('RACE')
        await heal('RACE')

        expectRuns(2)
    })
})
