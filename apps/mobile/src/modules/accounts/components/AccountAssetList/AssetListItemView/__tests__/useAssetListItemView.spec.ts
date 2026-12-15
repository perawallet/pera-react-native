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

import { describe, it, expect, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import type { AccountHoldingsLiteRow } from '@perawallet/wallet-core-accounts'
import { useAssetListItemView } from '../useAssetListItemView'

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    // The row carries no joined metadata here; the conversion is what matters.
    assetFromHoldingLiteRow: () => null,
}))

const holding = {
    assetId: '31566704',
    amount: new Decimal(1_000_000),
    usdPrice: null,
    usdChange24hPercent: null,
} as unknown as AccountHoldingsLiteRow

describe('useAssetListItemView', () => {
    it('converts the holding to the preferred currency', () => {
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: new Decimal(5),
        }))

        const { result } = renderHook(() =>
            useAssetListItemView({
                holding,
                chainId: 'algorand',
                convertFiat,
            }),
        )

        expect(convertFiat).toHaveBeenCalledWith(
            { chainId: 'algorand', assetId: '31566704' },
            holding.usdPrice,
            expect.anything(),
        )
        expect(result.current.fiat.displayCurrency).toBe('USD')
    })

    it("builds the unit price from the holding's price and 24h move", () => {
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: new Decimal(2),
        }))

        const { result } = renderHook(() =>
            useAssetListItemView({
                holding: {
                    ...holding,
                    usdPrice: new Decimal(2),
                    usdChange24hPercent: new Decimal('3.18'),
                },
                chainId: 'algorand',
                convertFiat,
            }),
        )

        expect(result.current.unitPrice?.value.toString()).toBe('2')
        expect(result.current.unitPrice?.change24hPercent?.toString()).toBe(
            '3.18',
        )
    })

    it('has no unit price for an unpriced holding', () => {
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: null,
        }))

        const { result } = renderHook(() =>
            useAssetListItemView({
                holding: {
                    ...holding,
                    usdPrice: null,
                    usdChange24hPercent: null,
                },
                chainId: 'algorand',
                convertFiat,
            }),
        )

        expect(result.current.unitPrice).toBeNull()
    })

    describe('as a group member', () => {
        const pricedHolding = {
            ...holding,
            usdPrice: new Decimal('1373.68'),
            usdChange24hPercent: new Decimal('-6.46'),
        }
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: new Decimal('1373.68'),
        }))

        it("hides the unit price when it is the group's", () => {
            const { result } = renderHook(() =>
                useAssetListItemView({
                    holding: pricedHolding,
                    chainId: 'ethereum',
                    convertFiat,
                    groupUsdPrice: new Decimal('1373.680'),
                }),
            )

            expect(result.current.unitPrice).toBeNull()
        })

        it("keeps a unit price that differs from the group's", () => {
            const { result } = renderHook(() =>
                useAssetListItemView({
                    holding: pricedHolding,
                    chainId: 'ethereum',
                    convertFiat,
                    groupUsdPrice: new Decimal('1370'),
                }),
            )

            expect(result.current.unitPrice?.change24hPercent?.toString()).toBe(
                '-6.46',
            )
        })

        it('keeps the unit price when the group has none', () => {
            const { result } = renderHook(() =>
                useAssetListItemView({
                    holding: pricedHolding,
                    chainId: 'ethereum',
                    convertFiat,
                    groupUsdPrice: null,
                }),
            )

            expect(result.current.unitPrice).not.toBeNull()
        })
    })

    it('shows the amount as unknown when the converter flags a placeholder zero', () => {
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: null,
            isPlaceholderZero: true,
        }))

        const { result } = renderHook(() =>
            useAssetListItemView({
                holding: { ...holding, amount: new Decimal(0) },
                chainId: 'ethereum',
                convertFiat,
            }),
        )

        expect(result.current.displayAmount).toBeNull()
    })

    it('shows the amount the chain reported otherwise', () => {
        const convertFiat = vi.fn(() => ({
            displayCurrency: 'USD',
            value: new Decimal(0),
        }))

        const { result } = renderHook(() =>
            useAssetListItemView({
                holding: { ...holding, amount: new Decimal(0) },
                chainId: 'ethereum',
                convertFiat,
            }),
        )

        expect(result.current.displayAmount).toEqual(new Decimal(0))
    })
})
