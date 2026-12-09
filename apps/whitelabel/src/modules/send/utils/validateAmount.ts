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
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

export type AmountError =
    | 'empty'
    | 'zero'
    | 'exceedsSpendable'
    | 'tooManyDecimals'

/** `amount` and `spendable` are display units of the asset; `decimals` is the asset's own. */
export const validateAmount = (
    amount: Optional<Decimal>,
    spendable: Decimal,
    decimals: number,
): Nullable<AmountError> => {
    if (amount === undefined) return 'empty'
    if (amount.lte(0)) return 'zero'
    if (amount.decimalPlaces() > decimals) return 'tooManyDecimals'
    if (amount.gt(spendable)) return 'exceedsSpendable'
    return null
}
