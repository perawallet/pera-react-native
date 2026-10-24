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
import {
    createQueryClientWrapper,
    createTestQueryClient,
} from '@test-utils/render'
import { MAX_WIDGET_NFTS } from '@modules/widgets'
import { useWatchNftsQuery } from '../useWatchNftsQuery'

const mocks = vi.hoisted(() => ({
    getAccountCollectiblesLite: vi.fn(),
    getAssetsByIds: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    getAccountCollectiblesLite: mocks.getAccountCollectiblesLite,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    getAssetsByIds: mocks.getAssetsByIds,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as never

const nft = (
    assetId: string,
    {
        isFavorited = true,
        hasImage = true,
        imageUrl = `https://x/${assetId}.png`,
    } = {},
) => ({
    assetId,
    name: `Asset ${assetId}`,
    peraMetadata: {
        isFavorited,
        collectible: {
            title: `NFT ${assetId}`,
            primaryImage: hasImage ? imageUrl : undefined,
        },
    },
})

const renderQuery = (addresses: string[], isEnabled = true) =>
    renderHook(() => useWatchNftsQuery(addresses, SCOPE, isEnabled), {
        wrapper: createQueryClientWrapper(),
    })

describe('useWatchNftsQuery', () => {
    beforeEach(() => {
        mocks.getAccountCollectiblesLite.mockReset()
        mocks.getAssetsByIds.mockReset()
    })

    it('returns only favorited collectibles that have an image', async () => {
        mocks.getAccountCollectiblesLite.mockResolvedValue([
            { assetId: '1' },
            { assetId: '2' },
            { assetId: '3' },
        ])
        mocks.getAssetsByIds.mockResolvedValue([
            nft('1'),
            nft('2', { isFavorited: false }),
            nft('3', { hasImage: false }),
        ])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(mocks.getAccountCollectiblesLite).toHaveBeenCalledWith({
            sources: [{ address: 'A', scope: SCOPE }],
            includeZeroBalance: false,
        })
        expect(result.current.nfts).toEqual([
            {
                assetId: '1',
                title: 'NFT 1',
                imageUrl: 'https://x/1.png',
            },
        ])
    })

    // The state builder filters by asset id, so a repeat would take a second slot.
    it('looks up a collectible held by two accounts once', async () => {
        mocks.getAccountCollectiblesLite
            .mockResolvedValueOnce([{ assetId: '1' }, { assetId: '2' }])
            .mockResolvedValueOnce([{ assetId: '2' }, { assetId: '3' }])
        mocks.getAssetsByIds.mockResolvedValue([])

        renderQuery(['A', 'B'])

        await waitFor(() =>
            expect(mocks.getAssetsByIds).toHaveBeenCalledWith({
                assetIds: ['1', '2', '3'],
                scope: SCOPE,
            }),
        )
    })

    it('keeps the holdings order whatever order the asset lookup returns', async () => {
        mocks.getAccountCollectiblesLite.mockResolvedValue([
            { assetId: '2' },
            { assetId: '1' },
        ])
        mocks.getAssetsByIds.mockResolvedValue([nft('1'), nft('2')])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts?.map(item => item.assetId)).toEqual([
            '2',
            '1',
        ])
    })

    it('caps the list at MAX_WIDGET_NFTS', async () => {
        const ids = Array.from({ length: 30 }, (_, i) => String(i + 1))
        mocks.getAccountCollectiblesLite.mockResolvedValue(
            ids.map(assetId => ({ assetId })),
        )
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) =>
                assetIds.map(id => nft(id)),
        )

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts).toHaveLength(MAX_WIDGET_NFTS)
    })

    it('looks up the collectibles in chunks of 200', async () => {
        const ids = Array.from({ length: 450 }, (_, i) => String(i + 1))
        mocks.getAccountCollectiblesLite.mockResolvedValue(
            ids.map(assetId => ({ assetId })),
        )
        mocks.getAssetsByIds.mockResolvedValue([])

        renderQuery(['A'])

        await waitFor(() =>
            expect(mocks.getAssetsByIds).toHaveBeenCalledTimes(3),
        )
        expect(
            mocks.getAssetsByIds.mock.calls.map(
                ([params]) => params.assetIds.length,
            ),
        ).toEqual([200, 200, 50])
    })

    // Lite rows come newest first, which is where spam collects.
    it('finds a favorite far down a long list', async () => {
        const ids = Array.from({ length: 250 }, (_, i) => String(i + 1))
        mocks.getAccountCollectiblesLite.mockResolvedValue(
            ids.map(assetId => ({ assetId })),
        )
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) =>
                assetIds.map(id => nft(id, { isFavorited: id === '250' })),
        )

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts?.map(item => item.assetId)).toEqual(['250'])
    })

    it('stops looking once the watch has enough', async () => {
        const ids = Array.from({ length: 600 }, (_, i) => String(i + 1))
        mocks.getAccountCollectiblesLite.mockResolvedValue(
            ids.map(assetId => ({ assetId })),
        )
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) =>
                assetIds.map(id => nft(id)),
        )

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts).toHaveLength(MAX_WIDGET_NFTS)
        expect(mocks.getAssetsByIds).toHaveBeenCalledTimes(1)
    })

    it('fills the list across chunks in holdings order', async () => {
        const ids = Array.from({ length: 400 }, (_, i) => String(i + 1))
        mocks.getAccountCollectiblesLite.mockResolvedValue(
            ids.map(assetId => ({ assetId })),
        )
        // Six favorites per chunk, so the cap needs both.
        mocks.getAssetsByIds.mockImplementation(
            async ({ assetIds }: { assetIds: string[] }) =>
                assetIds.map(id =>
                    nft(id, {
                        isFavorited: ['1', '2', '3', '4', '5', '6'].includes(
                            String(Number(id) % 200 || 200),
                        ),
                    }),
                ),
        )

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts?.map(item => item.assetId)).toEqual([
            '1',
            '2',
            '3',
            '4',
            '5',
            '6',
            '201',
            '202',
            '203',
            '204',
        ])
    })

    // The state builder would drop it, leaving the slot empty.
    it('skips a favorite whose image the watch could not be sent', async () => {
        mocks.getAccountCollectiblesLite.mockResolvedValue([
            { assetId: '1' },
            { assetId: '2' },
        ])
        mocks.getAssetsByIds.mockResolvedValue([
            nft('1', { imageUrl: 'http://x/1.png' }),
            nft('2'),
        ])

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toBeDefined())
        expect(result.current.nfts?.map(item => item.assetId)).toEqual(['2'])
    })

    it('reads nothing and stays undefined when disabled', () => {
        const { result } = renderQuery(['A'], false)

        expect(result.current.nfts).toBeUndefined()
        expect(mocks.getAccountCollectiblesLite).not.toHaveBeenCalled()
    })

    // A failed read must not hold back the whole watch state.
    it('reports no NFTs when the read fails', async () => {
        mocks.getAccountCollectiblesLite.mockRejectedValue(new Error('db'))

        const { result } = renderQuery(['A'])

        await waitFor(() => expect(result.current.nfts).toEqual([]))
    })

    it('keeps the NFTs it has when a refetch fails', async () => {
        mocks.getAccountCollectiblesLite.mockResolvedValue([{ assetId: '1' }])
        mocks.getAssetsByIds.mockResolvedValue([nft('1')])
        const queryClient = createTestQueryClient()
        const { result } = renderHook(
            () => useWatchNftsQuery(['A'], SCOPE, true),
            { wrapper: createQueryClientWrapper(queryClient) },
        )
        await waitFor(() => expect(result.current.nfts).toHaveLength(1))

        mocks.getAccountCollectiblesLite.mockRejectedValue(new Error('db'))
        await act(() => queryClient.invalidateQueries({ queryKey: ['watch'] }))

        // Past the failed refetch, so the hook has seen the error.
        await waitFor(() =>
            expect(
                queryClient.getQueryState(['watch', 'nfts', SCOPE, ['A']])
                    ?.status,
            ).toBe('error'),
        )
        expect(mocks.getAccountCollectiblesLite).toHaveBeenCalledTimes(2)
        expect(result.current.nfts).toHaveLength(1)
    })

    it('reports no NFTs when there are no addresses', () => {
        const { result } = renderQuery([])

        expect(result.current.nfts).toEqual([])
        expect(mocks.getAccountCollectiblesLite).not.toHaveBeenCalled()
    })
})
