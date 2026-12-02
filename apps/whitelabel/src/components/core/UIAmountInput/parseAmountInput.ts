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
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

const AMOUNT_SHAPE = /^\d*\.?\d*$/

/** Returns the normalised text and its value, or null for a keystroke to reject. */
export const parseAmountInput = (
    text: string,
    decimals: number,
): Nullable<{ text: string; value: Optional<Decimal> }> => {
    // decimal-pad shows "," on comma-decimal locales.
    const normalised = text.replace(/,/g, '.')
    if (!AMOUNT_SHAPE.test(normalised)) return null
    if (normalised === '') return { text: '', value: undefined }

    const hasPoint = normalised.includes('.')
    const [integerPart, fraction = ''] = normalised.split('.')
    if (hasPoint && (decimals === 0 || fraction.length > decimals)) return null

    const integer = integerPart.replace(/^0+(?=\d)/, '') || '0'
    return {
        text: hasPoint ? `${integer}.${fraction}` : integer,
        value: new Decimal(fraction ? `${integer}.${fraction}` : integer),
    }
}
