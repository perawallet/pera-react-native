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
vi.mock('@perawallet/wallet-core-shared', async () =>
    vi.importActual('@packages/shared/src/utils/strings'),
)
import { formatAssetBalance } from '../formatAssetBalance'

describe('formatAssetBalance', () => {
    it('trims trailing zeros and appends the symbol', () => {
        expect(formatAssetBalance(new Decimal('1.5'), 'ALGO')).toBe('1.5 ALGO')
    })

    it('shows a zero balance as a plain zero', () => {
        expect(formatAssetBalance(new Decimal(0), 'ALGO')).toBe('0 ALGO')
    })

    it('leaves the symbol off when the asset has none', () => {
        expect(formatAssetBalance(new Decimal('2'), '')).toBe('2')
    })
})
