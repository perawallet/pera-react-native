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

import { describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { SwapPayHolding } from '../groupSwapPayHoldings'
import {
    byFiatValueDesc,
    bySwapPayPriority,
    filterZeroBalancePayHoldings,
} from '../orderSwapPayHoldings'

vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-assets')
    >()),
    isNativeAssetId: (chainId: string, assetId: string) =>
        assetId === (chainId === 'algorand' ? '0' : 'native'),
}))

const holding = (
    assetId: string,
    amount: number,
    fiatValue: number | null,
    chainId = 'algorand',
): SwapPayHolding =>
    ({
        assetId,
        scope: { chainId, networkId: 'mainnet' },
        amount: new Decimal(amount),
        fiatValue: fiatValue === null ? null : new Decimal(fiatValue),
        holders: [],
    }) as unknown as SwapPayHolding

const idsOf = (holdings: readonly SwapPayHolding[]) =>
    holdings.map(h => h.assetId)

describe('byFiatValueDesc', () => {
    it('puts the highest value first and unpriced holdings last', () => {
        const sorted = [
            holding('unpriced', 1, null),
            holding('small', 1, 2),
            holding('large', 1, 30),
        ].sort(byFiatValueDesc)

        expect(idsOf(sorted)).toEqual(['large', 'small', 'unpriced'])
    })
})

describe('bySwapPayPriority', () => {
    it('puts native coins first, each group by fiat value', () => {
        const sorted = [
            holding('unpriced', 5, null),
            holding('large', 1, 30),
            holding('native', 1, 1, 'ethereum'),
            holding('0', 1, 2),
        ].sort(bySwapPayPriority)

        expect(idsOf(sorted)).toEqual(['0', 'native', 'large', 'unpriced'])
    })
})

describe('filterZeroBalancePayHoldings', () => {
    const mixed = [holding('funded', 3, 3), holding('empty', 0, 0)]

    it('hides the rows with no balance and counts them', () => {
        const result = filterZeroBalancePayHoldings(mixed, false)

        expect(idsOf(result.holdings)).toEqual(['funded'])
        expect(result.zeroBalanceCount).toBe(1)
    })

    it('keeps every row, in order, when they are shown', () => {
        const result = filterZeroBalancePayHoldings(mixed, true)

        expect(idsOf(result.holdings)).toEqual(['funded', 'empty'])
        expect(result.zeroBalanceCount).toBe(1)
    })

    it('keeps the rows with no balance when nothing is funded', () => {
        const result = filterZeroBalancePayHoldings(
            [holding('empty', 0, 0)],
            false,
        )

        expect(idsOf(result.holdings)).toEqual(['empty'])
        expect(result.zeroBalanceCount).toBe(0)
    })
})
