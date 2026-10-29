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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useWatchFavoritesQuery } from '../useWatchFavoritesQuery'

const mocks = vi.hoisted(() => ({
    useFavoritedHoldingsQuery: vi.fn(),
    canTogglePriceAlert: true,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useFavoritedHoldingsQuery: mocks.useFavoritedHoldingsQuery,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useChainCapability: () => mocks.canTogglePriceAlert,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as never
const PRICE = new Decimal('1.5')

const favorited = (
    assetId: string,
    isPriceAlertEnabled?: boolean,
    usdPrice: Decimal | null = PRICE,
) => ({
    asset: {
        assetId,
        name: `Asset ${assetId}`,
        unitName: `A${assetId}`,
        peraMetadata: { isPriceAlertEnabled },
    },
    usdPrice,
})

const holdings = (value: unknown[] | undefined, isError = false) =>
    mocks.useFavoritedHoldingsQuery.mockReturnValue({
        holdings: value,
        isError,
    })

const renderQuery = (addresses: string[], isEnabled = true) =>
    renderHook(() => useWatchFavoritesQuery(addresses, SCOPE, isEnabled))

describe('useWatchFavoritesQuery', () => {
    beforeEach(() => {
        mocks.useFavoritedHoldingsQuery.mockReset()
        mocks.canTogglePriceAlert = true
    })

    it('asks for up to 20 favorites of the given accounts', () => {
        holdings(undefined)

        renderQuery(['A', 'B'])

        expect(mocks.useFavoritedHoldingsQuery).toHaveBeenCalledWith(
            ['A', 'B'],
            SCOPE,
            { limit: 20, enabled: true },
        )
    })

    it('maps each favorite to a watch row', () => {
        holdings([favorited('1', true), favorited('3', undefined, null)])

        const { result } = renderQuery(['A'])

        expect(result.current.favorites).toEqual([
            {
                assetId: '1',
                name: 'Asset 1',
                unitName: 'A1',
                usdPrice: PRICE,
                isPriceAlertEnabled: true,
                canToggleAlert: true,
            },
            {
                assetId: '3',
                name: 'Asset 3',
                unitName: 'A3',
                usdPrice: null,
                isPriceAlertEnabled: false,
                canToggleAlert: true,
            },
        ])
    })

    it('cannot toggle an alert on a chain without price alerts', () => {
        mocks.canTogglePriceAlert = false
        holdings([favorited('1', true)])

        const { result } = renderQuery(['A'])

        expect(result.current.favorites?.[0]?.canToggleAlert).toBe(false)
    })

    it('stays undefined while loading or disabled', () => {
        holdings(undefined)

        expect(renderQuery(['A']).result.current.favorites).toBeUndefined()
        expect(
            renderQuery(['A'], false).result.current.favorites,
        ).toBeUndefined()
    })

    // A failed read must not hold back the whole watch state.
    it('reports no favorites when the first read fails or there are no accounts', () => {
        holdings(undefined, true)
        expect(renderQuery(['A']).result.current.favorites).toEqual([])

        holdings(undefined)
        expect(renderQuery([]).result.current.favorites).toEqual([])
    })

    it('keeps the favorites it has when a refetch fails', () => {
        holdings([favorited('1')], true)

        const { result } = renderQuery(['A'])

        expect(result.current.favorites).toHaveLength(1)
    })
})
