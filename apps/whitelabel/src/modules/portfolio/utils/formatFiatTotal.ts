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
import { formatCurrency, type Nullable } from '@perawallet/wallet-core-shared'

const FIAT_PRECISION = 2
const ONE_CENT = new Decimal('0.01')

// Unknown is a dash and a non-zero value under a cent is a bound, so a shown
// "0.00" always means a real zero balance.
export const formatFiatTotal = (
    value: Nullable<Decimal>,
    currency: string,
): string => {
    if (value === null) return '—'
    if (!value.isZero() && value.abs().lt(ONE_CENT)) {
        return `< ${formatCurrency(ONE_CENT, FIAT_PRECISION, currency)}`
    }
    return formatCurrency(value, FIAT_PRECISION, currency)
}
