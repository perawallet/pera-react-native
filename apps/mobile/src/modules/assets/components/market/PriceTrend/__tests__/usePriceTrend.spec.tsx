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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import {
    useAssetPriceHistoryQuery,
    useAssetPricesQuery,
} from '@perawallet/wallet-core-assets'
import type { AssetFiatConverter } from '@modules/assets/hooks/useAssetListFiatConverter'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import { usePriceTrend } from '../usePriceTrend'

const SCOPE = { chainId: ALGORAND_CHAIN_ID, networkId: 'mainnet' } as const

const converter = vi.hoisted(() => ({
    current: null as unknown as AssetFiatConverter,
}))
vi.mock('@modules/assets/hooks/useAssetListFiatConverter', () => ({
    useAssetListFiatConverter: () => converter.current,
}))

const mockConverter = (convert: AssetFiatConverter) => {
    converter.current = convert
}

const inUsd: AssetFiatConverter = (_ref, usd, amount) => ({
    displayCurrency: 'USD',
    value: usd ? usd.mul(amount) : null,
})

vi.mock('@perawallet/wallet-core-assets', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-assets')>()
    return {
        ...actual,
        useAssetPriceHistoryQuery: vi.fn(),
        useAssetPricesQuery: vi.fn(),
    }
})

const point = (usdPrice: number) => ({
    datetime: new Date('2026-07-01'),
    usdPrice: new Decimal(usdPrice),
})

const mockQuery = (
    data: ReturnType<typeof point>[] | undefined,
    isPaused: boolean,
    isUnavailableOnNetwork = false,
    { isError = false, isSuccess = false } = {},
) => {
    vi.mocked(useAssetPriceHistoryQuery).mockReturnValue({
        data,
        isPaused,
        isError,
        isSuccess,
        isUnavailableOnNetwork,
    } as unknown as ReturnType<typeof useAssetPriceHistoryQuery>)
}

const mockStoredPrice = (
    stored: { usdPrice: string; usdChange24hPercent?: string } | undefined,
) => {
    vi.mocked(useAssetPricesQuery).mockReturnValue({
        data: new Map(
            stored
                ? [
                      [
                          '0',
                          {
                              assetId: '0',
                              usdPrice: new Decimal(stored.usdPrice),
                              ...(stored.usdChange24hPercent && {
                                  usdChange24hPercent: new Decimal(
                                      stored.usdChange24hPercent,
                                  ),
                              }),
                          },
                      ],
                  ]
                : [],
        ),
    } as unknown as ReturnType<typeof useAssetPricesQuery>)
}

describe('usePriceTrend', () => {
    beforeEach(() => {
        vi.mocked(useAssetPriceHistoryQuery).mockReset()
        mockStoredPrice(undefined)
        mockConverter(inUsd)
    })

    describe('in a preferred currency other than USD', () => {
        it('gives the absolute change in that currency', () => {
            mockQuery([point(100), point(150)], false)
            mockConverter((_ref, usd, amount) => ({
                displayCurrency: 'EUR',
                value: usd ? usd.mul(amount).mul('0.9') : null,
            }))

            const { result } = renderHook(() =>
                usePriceTrend({
                    assetId: '123',
                    period: 'one-week',
                    scope: SCOPE,
                }),
            )

            expect(result.current.changeValue).toEqual(new Decimal(45))
            expect(result.current.displayCurrency).toBe('EUR')
            expect(result.current.changePercentage.toNumber()).toBe(50)
        })

        it('leaves the absolute change unknown while the rate is, and keeps the percentage', () => {
            mockQuery([point(100), point(150)], false)
            mockConverter(() => ({ displayCurrency: 'EUR', value: null }))

            const { result } = renderHook(() =>
                usePriceTrend({
                    assetId: '123',
                    period: 'one-week',
                    scope: SCOPE,
                }),
            )

            expect(result.current.changeValue).toBeNull()
            expect(result.current.changePercentage.toNumber()).toBe(50)
            expect(result.current.isHidden).toBe(false)
        })
    })

    it("prices a native coin's own move in the currency its price header falls back to", () => {
        // The converter swaps to the fallback currency only when it is told
        // which chain and asset the amount belongs to.
        mockQuery([point(100), point(150)], false)
        const convert = vi.fn<AssetFiatConverter>((ref, usd, amount) => ({
            displayCurrency: ref?.assetId === '0' ? 'USD' : 'ALGO',
            value: usd ? usd.mul(amount) : null,
        }))
        mockConverter(convert)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '0', period: 'one-week', scope: SCOPE }),
        )

        expect(convert).toHaveBeenCalledWith(
            { chainId: SCOPE.chainId, assetId: '0' },
            new Decimal(50),
            new Decimal(1),
        )
        expect(result.current.displayCurrency).toBe('USD')
    })

    describe('with the chart and its period hidden', () => {
        it("shows the stored 24h change Home shows, not the chart period's", () => {
            // A week down 20%, a day up 2.13%: only the day may show.
            mockQuery([point(0.119), point(0.094719)], false)
            mockStoredPrice({
                usdPrice: '0.094719',
                usdChange24hPercent: '2.13',
            })

            const { result } = renderHook(() =>
                usePriceTrend({
                    assetId: '0',
                    period: 'one-week',
                    scope: SCOPE,
                    isPeriodShown: false,
                }),
            )

            const price = new Decimal('0.094719')
            expect(result.current.changePercentage).toEqual(new Decimal('2.13'))
            expect(result.current.changeValue).toEqual(
                price.minus(price.div('1.0213')),
            )
            expect(result.current.isPositive).toBe(true)
            expect(result.current.isHidden).toBe(false)
        })

        it('reads a move that rounds to 0.00% as flat, as Home does', () => {
            mockQuery([point(100), point(150)], false)
            mockStoredPrice({
                usdPrice: '100000',
                usdChange24hPercent: '-0.004',
            })

            const { result } = renderHook(() =>
                usePriceTrend({
                    assetId: '0',
                    period: 'one-week',
                    scope: SCOPE,
                    isPeriodShown: false,
                }),
            )

            expect(result.current.changePercentage.isZero()).toBe(true)
            expect(result.current.changeValue?.isZero()).toBe(true)
            expect(result.current.isHidden).toBe(false)
        })

        it('hides the trend when no 24h change is stored', () => {
            mockQuery([point(0.119), point(0.094719)], false)
            mockStoredPrice({ usdPrice: '0.094719' })

            const { result } = renderHook(() =>
                usePriceTrend({
                    assetId: '0',
                    period: 'one-week',
                    scope: SCOPE,
                    isPeriodShown: false,
                }),
            )

            expect(result.current.isHidden).toBe(true)
        })
    })

    it('reads the price history on the scope it is given', () => {
        mockQuery([point(100), point(150)], false)
        const testnet = {
            chainId: ALGORAND_CHAIN_ID,
            networkId: 'testnet',
        } as const

        renderHook(() =>
            usePriceTrend({
                assetId: '123',
                period: 'one-week',
                scope: testnet,
            }),
        )

        expect(useAssetPriceHistoryQuery).toHaveBeenCalledWith(
            testnet,
            '123',
            'one-week',
        )
    })

    it('computes the percent and absolute change across the series', () => {
        mockQuery([point(100), point(150)], false)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.changePercentage.toNumber()).toBe(50)
        expect(result.current.changeValue?.toNumber()).toBe(50)
        expect(result.current.isPositive).toBe(true)
        expect(result.current.isHidden).toBe(false)
    })

    it('uses the selected data point as the trend endpoint', () => {
        mockQuery([point(100), point(150)], false)

        const { result } = renderHook(() =>
            usePriceTrend({
                assetId: '123',
                period: 'one-week',
                scope: SCOPE,
                selectedDataPoint: point(80),
            }),
        )

        expect(result.current.changePercentage.toNumber()).toBe(-20)
        expect(result.current.isPositive).toBe(false)
    })

    it('hides the trend when offline-paused with no data', () => {
        mockQuery(undefined, true)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('hides the trend when offline-paused with an empty series', () => {
        mockQuery([], true)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('keeps showing the last-known trend when paused with stale data', () => {
        mockQuery([point(100), point(150)], true)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(false)
        expect(result.current.changePercentage.toNumber()).toBe(50)
    })

    it('hides the trend on a network with no Pera backend, even with no data', () => {
        mockQuery(undefined, false, true)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('does not fake a trend from stale data on a network with no Pera backend', () => {
        // Unavailable is a permanent condition, not an offline blip — data
        // left over from a different network must not render a trend.
        mockQuery([point(100), point(150)], false, true)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('hides the trend when the history failed with no data', () => {
        mockQuery(undefined, false, false, { isError: true })

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('hides the trend when the history loaded an empty series', () => {
        mockQuery([], false, false, { isSuccess: true })

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(true)
    })

    it('keeps the trend when a refetch failed but stale points remain', () => {
        mockQuery([point(100), point(150)], false, false, { isError: true })

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(false)
    })

    it('does not hide the trend during an online load', () => {
        mockQuery(undefined, false)

        const { result } = renderHook(() =>
            usePriceTrend({ assetId: '123', period: 'one-week', scope: SCOPE }),
        )

        expect(result.current.isHidden).toBe(false)
        expect(result.current.changePercentage.toNumber()).toBe(0)
    })
})
