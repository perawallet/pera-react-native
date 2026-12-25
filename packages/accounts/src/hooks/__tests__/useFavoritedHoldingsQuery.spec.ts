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

// @vitest-environment jsdom
import React from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { describe, expect, it, beforeEach, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const mocks = vi.hoisted(() => ({
    getAccountHoldingsLite: vi.fn(),
    getAssetsByIds: vi.fn(),
}))

vi.mock('../../db', () => ({
    getAccountHoldingsLite: mocks.getAccountHoldingsLite,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    getAssetsByIds: mocks.getAssetsByIds,
}))

import { useFavoritedHoldingsQuery } from '../useFavoritedHoldingsQuery'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const PRICE = new Decimal('1.5')

const holding = (
    assetId: string,
    isFavorited: boolean,
    usdPrice: Decimal | null = PRICE,
) => ({ assetId, isFavorited, usdPrice })

const asset = (assetId: string) => ({ assetId })

const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
        QueryClientProvider,
        {
            client: new QueryClient({
                defaultOptions: { queries: { retry: false } },
            }),
        },
        children,
    )

const renderQuery = (addresses: string[], limit = 20, enabled = true) =>
    renderHook(
        () => useFavoritedHoldingsQuery(addresses, SCOPE, { limit, enabled }),
        { wrapper },
    )

beforeEach(() => {
    vi.resetAllMocks()
})

describe('useFavoritedHoldingsQuery', () => {
    it('returns only favorited holdings, deduped across accounts with the first price', async () => {
        mocks.getAccountHoldingsLite
            .mockResolvedValueOnce([
                holding('1', true),
                holding('2', false),
                holding('3', true, null),
            ])
            .mockResolvedValueOnce([holding('3', true), holding('4', true)])
        mocks.getAssetsByIds.mockResolvedValue([
            asset('1'),
            asset('3'),
            asset('4'),
        ])

        const { result } = renderQuery(['B', 'A'])

        await waitFor(() => expect(result.current.holdings).toBeDefined())
        expect(mocks.getAccountHoldingsLite).toHaveBeenCalledWith({
            sources: [{ address: 'A', scope: SCOPE }],
            hideZeroBalance: true,
            hideNfts: true,
        })
        expect(mocks.getAssetsByIds).toHaveBeenCalledWith({
            assetIds: ['1', '3', '4'],
            scope: SCOPE,
        })
        expect(result.current.holdings).toEqual([
            { asset: asset('1'), usdPrice: PRICE },
            { asset: asset('3'), usdPrice: null },
            { asset: asset('4'), usdPrice: PRICE },
        ])
    })

    // The SQL join returns rows in its own order; a list must follow the
    // holdings order, or it reshuffles on every sync.
    it('keeps the holdings order whatever order the asset lookup returns', async () => {
        mocks.getAccountHoldingsLite.mockResolvedValue([
            holding('2', true),
            holding('1', true),
        ])
        mocks.getAssetsByIds.mockResolvedValue([asset('1'), asset('2')])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.holdings).toBeDefined())
        expect(result.current.holdings?.map(h => h.asset.assetId)).toEqual([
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

        await waitFor(() => expect(result.current.holdings).toBeDefined())
        expect(result.current.holdings?.map(h => h.asset.assetId)).toEqual([
            '2',
        ])
    })

    it('looks up no more than the limit', async () => {
        mocks.getAccountHoldingsLite.mockResolvedValue(
            Array.from({ length: 5 }, (_, i) => holding(String(i + 1), true)),
        )
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) => assetIds.map(asset),
        )

        const { result } = renderQuery(['A'], 3)

        await waitFor(() => expect(result.current.holdings).toHaveLength(3))
        expect(mocks.getAssetsByIds.mock.calls[0]?.[0].assetIds).toEqual([
            '1',
            '2',
            '3',
        ])
    })

    it('reads nothing when disabled or given no addresses', () => {
        const { result } = renderQuery(['A'], 20, false)
        renderQuery([])

        expect(result.current.holdings).toBeUndefined()
        expect(mocks.getAccountHoldingsLite).not.toHaveBeenCalled()
    })

    it('reports a failed read', async () => {
        mocks.getAccountHoldingsLite.mockRejectedValue(new Error('db'))

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.holdings).toBeUndefined()
    })
})
