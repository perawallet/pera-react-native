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

import { Decimal } from 'decimal.js'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import type { SwapQuote } from '../models'

// Stricter than `new Decimal`, which also takes hex, exponents and NaN.
const parseUsdValue = (raw: Maybe<string>): Nullable<Decimal> =>
    raw && /^\d+(\.\d+)?$/.test(raw) ? new Decimal(raw) : null

/**
 * Percent of the paid USD value that doesn't come back: zero when the output is
 * worth the same or more, null when it can't be worked out.
 */
export const swapUsdLossPercent = (
    quote: Pick<SwapQuote, 'amountInUsdValue' | 'amountOutUsdValue'>,
): Nullable<Decimal> => {
    const paid = parseUsdValue(quote.amountInUsdValue)
    const received = parseUsdValue(quote.amountOutUsdValue)
    if (!paid || !received || paid.isZero()) return null
    if (received.greaterThanOrEqualTo(paid)) return new Decimal(0)
    // Multiplied before dividing, so an exact limit stays exact.
    return paid.minus(received).times(100).dividedBy(paid)
}
