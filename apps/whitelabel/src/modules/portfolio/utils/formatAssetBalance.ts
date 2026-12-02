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
import { formatCurrency } from '@perawallet/wallet-core-shared'

// ponytail: fixed list precision, so a balance under 0.000001 reads as 0; use the asset's decimals if dust matters.
const BALANCE_PRECISION = 6

/** `balance` is in display units. */
export const formatAssetBalance = (
    balance: Decimal,
    symbol: string,
): string => {
    // No symbol and a minimum precision of 0: the plain number with trailing zeros trimmed.
    const amount = formatCurrency(
        balance,
        BALANCE_PRECISION,
        symbol,
        undefined,
        false,
        0,
    )
    return symbol ? `${amount} ${symbol}` : amount
}
