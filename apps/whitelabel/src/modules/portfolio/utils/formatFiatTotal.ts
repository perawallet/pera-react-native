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
import { formatCurrency, type Nullable } from '@perawallet/wallet-core-shared'

const FIAT_PRECISION = 2

// Unknown is a dash, never "0.00": a shown zero must mean a real zero balance.
export const formatFiatTotal = (
    value: Nullable<Decimal>,
    currency: string,
): string =>
    value === null ? '—' : formatCurrency(value, FIAT_PRECISION, currency)
