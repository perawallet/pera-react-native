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
import { act, renderHook, waitFor } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import {
    createQueryClientWrapper,
    createTestQueryClient,
} from '@test-utils/render'
import { useWatchFavoritesQuery } from '../useWatchFavoritesQuery'

const mocks = vi.hoisted(() => ({
    getAccountHoldingsLite: vi.fn(),
    getAssetsByIds: vi.fn(),
    canTogglePriceAlert: true,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    getAccountHoldingsLite: mocks.getAccountHoldingsLite,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    getAssetsByIds: mocks.getAssetsByIds,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useChainCapability: () => mocks.canTogglePriceAlert,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as never

const holding = (
    assetId: string,
    isFavorited: boolean,
    usdPrice: Decimal | null = new Decimal('1.5'),
) => ({ assetId, isFavorited, usdPrice })

const asset = (assetId: string, isPriceAlertEnabled?: boolean) => ({
    assetId,
    name: `Asset ${assetId}`,
    unitName: `A${assetId}`,
    peraMetadata: { isPriceAlertEnabled },
})

const renderQuery = (addresses: string[], isEnabled = true) =>
    renderHook(() => useWatchFavoritesQuery(addresses, SCOPE, isEnabled), {
        wrapper: createQueryClientWrapper(),
    })

describe('useWatchFavoritesQuery', () => {
    beforeEach(() => {
        mocks.getAccountHoldingsLite.mockReset()
        mocks.getAssetsByIds.mockReset()
        mocks.canTogglePriceAlert = true
    })

    it('returns only favorited holdings, deduped across accounts', async () => {
        mocks.getAccountHoldingsLite
            .mockResolvedValueOnce([
                holding('1', true),
                holding('2', false),
                holding('3', true, null),
            ])
            .mockResolvedValueOnce([holding('3', true), holding('4', true)])
        mocks.getAssetsByIds.mockResolvedValue([
            asset('1', true),
            asset('3'),
            asset('4', false),
        ])

        const { result } = renderQuery(['B', 'A'])

        await waitFor(() => expect(result.current.favorites).toBeDefined())
        expect(mocks.getAccountHoldingsLite).toHaveBeenCalledWith({
            sources: [{ address: 'A', scope: SCOPE }],
            hideZeroBalance: true,
            hideNfts: true,
        })
        expect(mocks.getAssetsByIds).toHaveBeenCalledWith({
            assetIds: ['1', '3', '4'],
            scope: SCOPE,
        })
        expect(result.current.favorites).toEqual([
            {
                assetId: '1',
                name: 'Asset 1',
                unitName: 'A1',
                usdPrice: new Decimal('1.5'),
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
            {
                assetId: '4',
                name: 'Asset 4',
                unitName: 'A4',
                usdPrice: new Decimal('1.5'),
                isPriceAlertEnabled: false,
                canToggleAlert: true,
            },
        ])
    })

    // The SQL join returns rows in its own order; the watch list must follow
    // the holdings order, or it reshuffles on every sync.
    it('keeps the holdings order whatever order the asset lookup returns', async () => {
        mocks.getAccountHoldingsLite.mockResolvedValue([
            holding('2', true),
            holding('1', true),
        ])
        mocks.getAssetsByIds.mockResolvedValue([asset('1'), asset('2')])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.favorites).toBeDefined())
        expect(result.current.favorites?.map(f => f.assetId)).toEqual([
            '2',
            '1',
        ])
    })

    it('skips a favorite whose asset record has not synced', async () => {
        mocks.getAccountHoldingsLite.mockResolvedValue([
            holding('1', true),
            holding('2', true),
        ])
        mocks.getAssetsByIds.mockResolvedValue([asset('2')])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.favorites).toBeDefined())
        expect(result.current.favorites?.map(f => f.assetId)).toEqual(['2'])
    })

    it('caps the list at 20 favorites', async () => {
        const rows = Array.from({ length: 30 }, (_, i) =>
            holding(String(i + 1), true),
        )
        mocks.getAccountHoldingsLite.mockResolvedValue(rows)
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) =>
                assetIds.map(id => asset(id)),
        )

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.favorites).toBeDefined())
        expect(result.current.favorites).toHaveLength(20)
        expect(mocks.getAssetsByIds.mock.calls[0]?.[0].assetIds).toHaveLength(
            20,
        )
    })

    it('cannot toggle an alert on a chain without price alerts', async () => {
        mocks.canTogglePriceAlert = false
        mocks.getAccountHoldingsLite.mockResolvedValue([holding('1', true)])
        mocks.getAssetsByIds.mockResolvedValue([asset('1', true)])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.favorites).toBeDefined())
        expect(result.current.favorites?.[0]?.canToggleAlert).toBe(false)
    })

    it('reads nothing and stays undefined when disabled', () => {
        const { result } = renderQuery(['A'], false)

        expect(result.current.favorites).toBeUndefined()
        expect(mocks.getAccountHoldingsLite).not.toHaveBeenCalled()
    })

    // A failed read must not hold back the whole watch state.
    it('reports no favorites when the read fails', async () => {
        mocks.getAccountHoldingsLite.mockRejectedValue(new Error('db'))

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.favorites).toEqual([]))
    })

    it('keeps the favorites it has when a refetch fails', async () => {
        mocks.getAccountHoldingsLite.mockResolvedValue([holding('1', true)])
        mocks.getAssetsByIds.mockResolvedValue([asset('1')])
        const queryClient = createTestQueryClient()
        const { result } = renderHook(
            () => useWatchFavoritesQuery(['A'], SCOPE, true),
            { wrapper: createQueryClientWrapper(queryClient) },
        )
        await waitFor(() => expect(result.current.favorites).toHaveLength(1))

        mocks.getAccountHoldingsLite.mockRejectedValue(new Error('db'))
        await act(() => queryClient.invalidateQueries({ queryKey: ['watch'] }))

        // Past the failed refetch, so the hook has seen the error.
        await waitFor(() =>
            expect(
                queryClient.getQueryState(['watch', 'favorites', SCOPE, ['A']])
                    ?.status,
            ).toBe('error'),
        )
        expect(mocks.getAccountHoldingsLite).toHaveBeenCalledTimes(2)
        expect(result.current.favorites).toHaveLength(1)
    })

    it('reports no favorites when there are no addresses', () => {
        const { result } = renderQuery([])

        expect(result.current.favorites).toEqual([])
        expect(mocks.getAccountHoldingsLite).not.toHaveBeenCalled()
    })
})
