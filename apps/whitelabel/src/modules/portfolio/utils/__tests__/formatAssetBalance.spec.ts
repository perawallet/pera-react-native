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

import { describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'

// The global stub formats nothing real; these assert the shared formatter's actual output.
vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual('@packages/shared/src/utils/strings')),
    ...(await vi.importActual('@packages/shared/src/utils/unit-conversion')),
}))
import { formatAssetBalance } from '../formatAssetBalance'

describe('formatAssetBalance', () => {
    it('keeps up to four decimals and at least two, then the symbol', () => {
        expect(formatAssetBalance(new Decimal('1.5'), 6, 'ALGO')).toBe(
            '1.50 ALGO',
        )
        expect(formatAssetBalance(new Decimal('1234.56789'), 6, 'ALGO')).toBe(
            '1,234.5678 ALGO',
        )
    })

    it('rounds down, so a balance never reads as more than is held', () => {
        expect(formatAssetBalance(new Decimal('0.9999996'), 18, 'ETH')).toBe(
            '0.9999 ETH',
        )
    })

    it('floors dust to a bound instead of a zero', () => {
        expect(formatAssetBalance(new Decimal('0.0000004'), 18, 'ETH')).toBe(
            '< 0.0001 ETH',
        )
    })

    it('shows a zero balance as a plain zero', () => {
        expect(formatAssetBalance(new Decimal(0), 6, 'ALGO')).toBe('0.00 ALGO')
    })

    it('never shows more decimals than the asset has', () => {
        expect(formatAssetBalance(new Decimal('5'), 0, 'TIX')).toBe('5 TIX')
        expect(formatAssetBalance(new Decimal('1.239'), 2, 'EURX')).toBe(
            '1.23 EURX',
        )
    })

    it('leaves the symbol off when the asset has none', () => {
        expect(formatAssetBalance(new Decimal('2'), 6, '')).toBe('2.00')
    })
})
