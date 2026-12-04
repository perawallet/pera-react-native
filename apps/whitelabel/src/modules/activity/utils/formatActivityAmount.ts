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
    ASSET_MAX_PRECISION,
    formatCurrency,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { ActivityRowModel } from '../hooks/useActivity'

const DEFAULT_PRECISION = 2
// Keeps 0.0000575 whole while a long amount fits a row's half width.
const ROW_SIGNIFICANT_DIGITS = 5

// `Decimal.e` is the first significant digit's exponent (0.004 → -3).
const compactPrecisionOf = (amount: Decimal): number =>
    !amount.isZero() && amount.toDecimalPlaces(DEFAULT_PRECISION).isZero()
        ? -amount.e
        : DEFAULT_PRECISION

/**
 * Mobile's History row policy, unlike the holdings list's: two decimals, or
 * to the first significant digit for an amount that would read 0.00 (a 0.004
 * ALGO fee). Past six decimals (ETH, ERC-20s), five significant digits,
 * rounded down so a row never reads as more than moved. `amount` is in
 * display units.
 */
export const formatActivityAmount = (
    amount: Decimal,
    decimals: number,
    symbol: string,
): string => {
    const isLong = decimals > ASSET_MAX_PRECISION
    const precision = isLong
        ? Math.min(
              decimals,
              Math.max(
                  DEFAULT_PRECISION,
                  ROW_SIGNIFICANT_DIGITS - 1 - amount.e,
              ),
          )
        : compactPrecisionOf(amount)
    const shown = isLong
        ? amount.toDecimalPlaces(precision, Decimal.ROUND_DOWN)
        : amount
    const text = formatCurrency(
        shown,
        precision,
        symbol,
        undefined,
        false,
        Math.min(DEFAULT_PRECISION, decimals),
    )
    return symbol ? `${text} ${symbol}` : text
}

const SIGN: Record<ActivityRowModel['direction'], string> = {
    in: '+',
    out: '-',
    self: '',
}

/**
 * Every decimal the asset has, trailing zeros trimmed to two: a detail shows
 * what moved exactly, where a row rounds. `amount` is in display units.
 */
export const formatExactActivityAmount = (
    amount: Decimal,
    decimals: number,
    symbol: string,
): string => {
    const text = formatCurrency(
        amount,
        decimals,
        symbol,
        undefined,
        false,
        Math.min(DEFAULT_PRECISION, decimals),
    )
    return symbol ? `${text} ${symbol}` : text
}

/** Undefined for a row that moved no asset; a zero carries no sign. */
export const signedActivityAmountOf = (
    {
        direction,
        amount,
        decimals,
        symbol,
    }: Pick<ActivityRowModel, 'direction' | 'amount' | 'decimals' | 'symbol'>,
    { isExact = false }: { isExact?: boolean } = {},
): Optional<string> => {
    if (!amount) return undefined
    const format = isExact ? formatExactActivityAmount : formatActivityAmount
    const sign = amount.isZero() ? '' : SIGN[direction]
    return `${sign}${format(amount, decimals, symbol)}`
}
