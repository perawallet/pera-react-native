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
import { formatCurrency } from '@perawallet/wallet-core-shared'
import { formatFiatTotal } from '../formatFiatTotal'

describe('formatFiatTotal', () => {
    it('shows a dash for an unknown value, never a zero', () => {
        expect(formatFiatTotal(null, 'USD')).toBe('—')
    })

    it('shows a known zero as a real zero', () => {
        expect(formatFiatTotal(new Decimal(0), 'USD')).toBe(
            formatCurrency(new Decimal(0), 2, 'USD'),
        )
        expect(formatFiatTotal(new Decimal(0), 'USD')).toBe('$ 0.00')
    })

    it('formats a value the way the shared currency formatter does', () => {
        const value = new Decimal('1234.5')

        expect(formatFiatTotal(value, 'USD')).toBe(
            formatCurrency(value, 2, 'USD'),
        )
        expect(formatFiatTotal(value, 'USD')).toBe('$ 1,234.50')
    })

    it('shows a known value under one cent as a bound, never a zero', () => {
        expect(formatFiatTotal(new Decimal('0.004'), 'USD')).toBe('< $ 0.01')
    })
})
