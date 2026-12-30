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
import {
    isPriceImpactWarningCovered,
    priceImpactWarningOf,
} from './priceImpact'
import { chargesHigherFee } from './swapFees'
import type { SwapWarningThresholds } from './swapPriceImpactThresholds'
import { pickBestByAmountOut } from './swapQuoteHelpers'

/**
 * How long a fetched quote stays executable on the client, even when the
 * router's own expiry is later: a paused confirm must not carry a minutes-old
 * price into execution.
 */
export const SWAP_QUOTE_TTL_MS = 60_000

/** A quote without a `fetchedAt` stamp predates the freshness contract, so it counts as stale. */
export const isQuoteFresh = (
    quote: SwapQuote,
    nowMs: number = Date.now(),
): boolean =>
    quote.fetchedAt !== undefined &&
    nowMs - quote.fetchedAt <= SWAP_QUOTE_TTL_MS &&
    nowMs < (quote.expiresAt ?? Number.POSITIVE_INFINITY)

/** The life a quote needs at confirm to get through preflight and order creation. */
export const SWAP_QUOTE_EXECUTION_MARGIN_MS = 15_000

const floorOf = (quote: SwapQuote): Decimal =>
    quote.minimumAmountOut ?? quote.amountOut

/**
 * A fresh offer the user didn't confirm may run only when it is the same
 * provider's, its guaranteed floor is no lower than the confirmed one, it
 * charges no higher Pera or provider fee and it needs no extra confirmation the
 * confirmed one didn't already get. An offer with no minimum guarantees
 * nothing, so it can't replace one that had it.
 */
export const pickRefreshedQuote = (
    confirmed: SwapQuote,
    offers: readonly SwapQuote[],
    thresholds: SwapWarningThresholds,
    nowMs: number = Date.now(),
): Nullable<SwapQuote> => {
    const confirmedWarning = priceImpactWarningOf(confirmed, thresholds)
    return pickBestByAmountOut(
        offers.filter(
            offer =>
                offer.provider === confirmed.provider &&
                isQuoteFresh(offer, nowMs) &&
                (offer.minimumAmountOut !== null ||
                    confirmed.minimumAmountOut === null) &&
                floorOf(offer).gte(floorOf(confirmed)) &&
                !chargesHigherFee(confirmed, offer) &&
                isPriceImpactWarningCovered(
                    confirmedWarning,
                    priceImpactWarningOf(offer, thresholds),
                ),
        ),
    )
}
