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
import { usePreferredAmount } from '../usePreferredAmount'

const mockUseCurrency = vi.hoisted(() => vi.fn())
const mockUseAssetPricesQuery = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: mockUseCurrency,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useAssetPricesQuery: mockUseAssetPricesQuery,
}))

describe('usePreferredAmount', () => {
    beforeEach(() => {
        vi.clearAllMocks()

        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'USD',
            usdToPreferred: (v: Decimal) => v,
        })

        mockUseAssetPricesQuery.mockReturnValue({
            data: new Map(),
            isPending: false,
        })
    })

    it('displays in preferred fiat currency with converted value', () => {
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'EUR',
            usdToPreferred: (v: Decimal) => v.mul(new Decimal('0.85')),
        })

        const usdPrices = new Map([
            ['0', { assetId: '0', usdPrice: new Decimal('1') }],
        ])
        mockUseAssetPricesQuery.mockReturnValue({
            data: usdPrices,
            isPending: false,
        })

        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(10), '0'),
        )

        expect(result.current.displayCurrency).toBe('EUR')
        // 10 * 1 (USD price) = 10 USD, usdToPreferred(10) = 10 * 0.85 = 8.5
        expect(result.current.convertedValue).toEqual(new Decimal(8.5))
        expect(result.current.isPending).toBe(false)
    })

    it('returns isPending=true while fiat prices load', () => {
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'EUR',
            usdToPreferred: (v: Decimal) => v,
        })

        mockUseAssetPricesQuery.mockReturnValue({
            data: new Map(),
            isPending: true,
        })

        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(10), '0'),
        )

        expect(result.current.isPending).toBe(true)
        expect(result.current.convertedValue).toBeNull()
    })

    it('returns no value, not zero, for an asset with no price', () => {
        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(10), '0'),
        )

        expect(result.current.isPending).toBe(false)
        expect(result.current.convertedValue).toBeNull()
    })

    it('values a zero amount at zero without a price', () => {
        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(0), '0'),
        )

        expect(result.current.convertedValue).toEqual(new Decimal(0))
    })

    it('keeps a real zero price as zero', () => {
        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(10), '0', new Decimal(0)),
        )

        expect(result.current.convertedValue).toEqual(new Decimal(0))
    })

    it('passes null through when sourceAmount is null', () => {
        const { result } = renderHook(() => usePreferredAmount(null, '0'))

        expect(result.current.convertedValue).toBeNull()
        expect(result.current.isPending).toBe(false)
    })

    it('passes undefined through when sourceAmount is undefined', () => {
        const { result } = renderHook(() => usePreferredAmount(undefined, '0'))

        expect(result.current.convertedValue).toBeNull()
    })

    it('uses pre-fetched usdPrice and skips asset price query', () => {
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'EUR',
            usdToPreferred: (v: Decimal) => v.mul(new Decimal('0.85')),
        })

        // Return empty map — should not matter since preFetchedUsdPrice is provided
        mockUseAssetPricesQuery.mockReturnValue({
            data: new Map(),
            isPending: false,
        })

        const { result } = renderHook(() =>
            usePreferredAmount(new Decimal(10), '123', new Decimal('1.50')),
        )

        expect(result.current.displayCurrency).toBe('EUR')
        // 10 * 1.50 = 15 USD, usdToPreferred(15) = 15 * 0.85 = 12.75
        expect(result.current.convertedValue).toEqual(new Decimal(12.75))
        expect(result.current.isPending).toBe(false)

        expect(mockUseAssetPricesQuery).toHaveBeenCalledWith(
            expect.anything(),
            [],
            false,
        )
    })

    it('prices the asset on the scope it is given', () => {
        const scope = { chainId: 'ethereum', networkId: 'mainnet' } as const
        mockUseCurrency.mockReturnValue({
            preferredCurrency: 'EUR',
            usdToPreferred: (v: Decimal) => v,
        })
        mockUseAssetPricesQuery.mockReturnValue({
            data: new Map(),
            isPending: false,
        })

        renderHook(() =>
            usePreferredAmount(new Decimal(1), '0xabc', undefined, scope),
        )

        expect(mockUseAssetPricesQuery).toHaveBeenCalledWith(
            scope,
            ['0xabc'],
            true,
        )
    })
})
