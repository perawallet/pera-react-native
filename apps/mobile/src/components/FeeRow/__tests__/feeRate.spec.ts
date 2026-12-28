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
import { describe, it, expect, vi } from 'vitest'
import { describeFeeRate } from '../feeRate'

// The global mock stubs formatNumber, which is what writes the number here.
vi.mock('@perawallet/wallet-core-shared', () =>
    vi.importActual('@perawallet/wallet-core-shared'),
)

const rate = (value: string) => ({ value: new Decimal(value), unit: 'sat/vB' })

describe('describeFeeRate', () => {
    it.each([
        ['en-US', '1.5', '1.5 sat/vB'],
        ['de-DE', '1.5', '1,5 sat/vB'],
        ['en-US', '12', '12 sat/vB'],
        ['en-US', '1234.5', '1,234.5 sat/vB'],
    ])('reads %s %s as %s', (locale, value, expected) => {
        expect(describeFeeRate(rate(value), locale)).toBe(expected)
    })

    it('keeps every digit of a fine rate rather than rounding it', () => {
        expect(describeFeeRate(rate('1.000000015'), 'en-US')).toBe(
            '1.000000015 sat/vB',
        )
    })
})
