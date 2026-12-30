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
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SwapQuote } from '../models'
import type { SwapWarningThresholds } from './swapPriceImpactThresholds'
import { swapUsdLossPercent } from './swapUsdLoss'

/** Why a swap needs an extra confirmation. `percent` is the quoted impact, or the USD value lost. */
export type PriceImpactWarning =
    | { kind: 'very-high'; percent: Decimal }
    | { kind: 'usd-loss'; percent: Decimal }
    | { kind: 'unknown' }

export const hasHighPriceImpact = (
    { priceImpact }: Pick<SwapQuote, 'priceImpact'>,
    thresholdPercent: number,
): boolean => priceImpact?.greaterThanOrEqualTo(thresholdPercent) ?? false

export const priceImpactWarningOf = (
    quote: Pick<
        SwapQuote,
        'priceImpact' | 'amountInUsdValue' | 'amountOutUsdValue'
    >,
    { high, usdLoss }: SwapWarningThresholds,
): Nullable<PriceImpactWarning> => {
    if (quote.priceImpact) {
        return hasHighPriceImpact(quote, high)
            ? { kind: 'very-high', percent: quote.priceImpact }
            : null
    }
    const loss = swapUsdLossPercent(quote)
    if (!loss) return { kind: 'unknown' }
    return loss.greaterThanOrEqualTo(usdLoss)
        ? { kind: 'usd-loss', percent: loss }
        : null
}

/** Whether confirming `confirmed` also confirms `next`. */
export const isPriceImpactWarningCovered = (
    confirmed: Nullable<PriceImpactWarning>,
    next: Nullable<PriceImpactWarning>,
): boolean => {
    if (!next) return true
    if (next.kind === 'unknown') return confirmed?.kind === 'unknown'
    // Compared as displayed: a change the user can't see isn't a worse quote.
    return (
        confirmed?.kind === next.kind &&
        next.percent
            .toDecimalPlaces(2)
            .lessThanOrEqualTo(confirmed.percent.toDecimalPlaces(2))
    )
}
