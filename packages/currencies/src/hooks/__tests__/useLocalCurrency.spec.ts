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

import { vi, describe, it, expect, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useLocalCurrency } from '../useLocalCurrency'

const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const mockUseCurrency = vi.hoisted(() => vi.fn())
vi.mock('../useCurrency', () => ({
    useCurrency: mockUseCurrency,
}))

const mockUseCurrenciesQuery = vi.hoisted(() => vi.fn())
vi.mock('../useCurrenciesQuery', () => ({
    useCurrenciesQuery: mockUseCurrenciesQuery,
}))

describe('useLocalCurrency', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'EUR',
            usdToPreferred: (usd: Decimal) => usd.mul(new Decimal('0.9')),
        })
        mockUseCurrenciesQuery.mockReturnValue({
            data: [
                { id: 'EUR', name: 'Euro', symbol: '€' },
                { id: 'USD', name: 'US Dollar', symbol: '$' },
            ],
        })
    })

    it('uses the preferred fiat with the usdToPreferred rate', () => {
        const { result } = renderHook(() => useLocalCurrency(ALGORAND_TESTNET))

        expect(result.current.localCurrency).toBe('EUR')
        expect(result.current.localCurrencySymbol).toBe('€')
        expect(result.current.localRate?.toString()).toBe('0.9')
    })

    it('falls back to the currency code when no symbol is known', () => {
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'AED',
            usdToPreferred: (usd: Decimal) => usd,
        })
        mockUseCurrenciesQuery.mockReturnValue({
            data: [{ id: 'EUR', name: 'Euro', symbol: '€' }],
        })

        const { result } = renderHook(() => useLocalCurrency(ALGORAND_TESTNET))

        expect(result.current.localCurrencySymbol).toBe('AED')
    })
})
