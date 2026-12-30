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

/**
 * The router sends the impact as a fraction (0.05 is 5%); this returns percent.
 * Null means unknown, which is not the same as no impact.
 */
export const parsePriceImpact = (
    raw: Maybe<string | number>,
): Nullable<Decimal> => {
    if (raw === null || raw === undefined) return null
    let fraction: Decimal
    try {
        fraction = new Decimal(raw)
    } catch {
        return null
    }
    return fraction.isFinite() ? fraction.times(100) : null
}
