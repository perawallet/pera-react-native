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
import {
    baseUnitsToDisplayUnits,
    formatCurrency,
} from '@perawallet/wallet-core-shared'

// Mobile's list policy: up to 4 decimals, at least 2, never more than the asset has.
const LIST_MAX_PRECISION = 4
const LIST_MIN_PRECISION = 2

/** `balance` is in display units; `decimals` is the asset's own. */
export const formatAssetBalance = (
    balance: Decimal,
    decimals: number,
    symbol: string,
): string => {
    const precision = Math.min(LIST_MAX_PRECISION, decimals)
    // The smallest step shown: one unit in the last kept decimal place.
    const floor = baseUnitsToDisplayUnits(1, precision)
    // Dust reads as a bound ("< 0.0001"), not as an empty balance.
    const isDust = !balance.isZero() && balance.abs().lt(floor)
    // Down, so a balance never reads as more than the account holds.
    const shown = isDust
        ? floor
        : balance.toDecimalPlaces(precision, Decimal.ROUND_DOWN)
    const amount = formatCurrency(
        shown,
        precision,
        symbol,
        undefined,
        false,
        Math.min(LIST_MIN_PRECISION, decimals),
    )
    const text = isDust ? `< ${amount}` : amount
    return symbol ? `${text} ${symbol}` : text
}
