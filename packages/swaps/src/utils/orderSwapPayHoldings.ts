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

import type { Decimal } from 'decimal.js'
import { isNativeAssetId } from '@perawallet/wallet-core-assets'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SwapPayHolding } from './groupSwapPayHoldings'

/** Sort comparator: highest fiat value first, unpriced holdings last. */
export const byFiatValueDesc = (
    a: { fiatValue: Nullable<Decimal> },
    b: { fiatValue: Nullable<Decimal> },
): number => {
    if (a.fiatValue === null) return b.fiatValue === null ? 0 : 1
    if (b.fiatValue === null) return -1
    return b.fiatValue.comparedTo(a.fiatValue)
}

const isNative = (holding: SwapPayHolding): boolean =>
    isNativeAssetId(holding.scope.chainId, holding.assetId)

/** Sort comparator for the pay list: native coins first, then by fiat value. */
export const bySwapPayPriority = (
    a: SwapPayHolding,
    b: SwapPayHolding,
): number => Number(isNative(b)) - Number(isNative(a)) || byFiatValueDesc(a, b)

export type ZeroBalanceFilteredPayHoldings = {
    holdings: SwapPayHolding[]
    /** Rows that can be hidden; 0 when there's nothing funded to show instead. */
    zeroBalanceCount: number
}

/** Keeps order; with nothing funded the zero rows stay, or the list would be empty. */
export const filterZeroBalancePayHoldings = (
    holdings: readonly SwapPayHolding[],
    isShowingZeroBalances: boolean,
): ZeroBalanceFilteredPayHoldings => {
    const funded = holdings.filter(holding => !holding.amount.isZero())
    if (funded.length === 0) {
        return { holdings: [...holdings], zeroBalanceCount: 0 }
    }
    return {
        holdings: isShowingZeroBalances ? [...holdings] : funded,
        zeroBalanceCount: holdings.length - funded.length,
    }
}
