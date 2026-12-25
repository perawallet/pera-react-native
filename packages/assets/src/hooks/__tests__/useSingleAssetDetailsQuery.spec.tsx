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
import {
    toScopeKey,
    type AssetRef,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { act, renderHook, waitFor } from '@testing-library/react'
import { vi, describe, it, expect, beforeEach, afterEach } from 'vitest'
import { ChainAdapterNotRegisteredError } from '@perawallet/wallet-core-chain-contract'
import { QueryClient, onlineManager } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { useSingleAssetDetailsQuery } from '../useSingleAssetDetailsQuery'
import { getRemoteAssetDetailsQueryKey } from '../querykeys'
import { AssetUnavailableError, assetsChainAdapters } from '../../chain-adapter'
import {
    FAKE_NATIVE_ASSET,
    registerFakeAssetsAdapter,
} from '../../__tests__/fakeAssetsChain'
import { createWrapper } from './test-utils'

const mocks = vi.hoisted(() => ({
    getAssetById: vi.fn(),
    batchEnqueue: vi.fn(),
    getAssetMetadata: vi.fn(),
}))

vi.mock('../../db', () => ({
    getAssetById: mocks.getAssetById,
}))

vi.mock('../../services/assetBatchQueue', () => ({
    assetBatchQueue: { enqueue: mocks.batchEnqueue },
}))

const mainnetScope: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const makeAsset = (assetId: string, name: string) => ({
    assetId,
    decimals: 6,
    creator: { address: 'ADDR' },
    totalSupply: new Decimal(1000),
    name,
    unitName: 'TEST',
})

describe('useSingleAssetDetailsQuery', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        vi.clearAllMocks()
        mocks.getAssetById.mockResolvedValue(null)
        // Default: the bulk endpoint doesn't know the asset, so the read falls
        // through to the adapter's per-asset read.
        mocks.batchEnqueue.mockResolvedValue(undefined)
        mocks.getAssetMetadata.mockImplementation(async (ref: AssetRef) =>
            makeAsset(ref.assetId, 'Adapter Asset'),
        )
        registerFakeAssetsAdapter({ getAssetMetadata: mocks.getAssetMetadata })
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
    })

    afterEach(() => {
        // Restore the global onlineManager singleton so offline state set by a
        // test can't leak into subsequent tests.
        onlineManager.setOnline(true)
    })

    it('serves asset details from SQLite while offline', async () => {
        onlineManager.setOnline(false)
        const dbAsset = makeAsset('123', 'Offline DB Asset')
        mocks.getAssetById.mockResolvedValue(dbAsset)

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data).toEqual(dbAsset)
        expect(mocks.getAssetById).toHaveBeenCalledWith({
            assetId: '123',
            scope: { chainId: 'algorand', networkId: 'mainnet' } as const,
        })
    })

    it('reads asset from DB without asking the adapter', async () => {
        const dbAsset = {
            ...makeAsset('123', 'DB Asset'),
            peraMetadata: {
                isDeleted: false,
                verificationTier: 'verified',
                logo: 'https://logo/123.png',
            },
        }
        mocks.getAssetById.mockResolvedValue(dbAsset)

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data).toEqual(dbAsset)
        expect(mocks.batchEnqueue).not.toHaveBeenCalled()
        expect(mocks.getAssetMetadata).not.toHaveBeenCalled()
    })

    it.each([
        ['an unavailable asset', new AssetUnavailableError('123'), true],
        ['any other failure', new Error('bug'), false],
    ])('reports only a real fault: %s', async (_, failure, isExpected) => {
        mocks.getAssetMetadata.mockRejectedValue(failure)

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            { wrapper: createWrapper(queryClient) },
        )
        await waitFor(() => expect(result.current.isError).toBe(true))

        const [query] = queryClient.getQueryCache().getAll()
        const check = query.meta?.isExpectedFailure as (e: unknown) => boolean
        expect(check(query.state.error)).toBe(isExpected)
    })

    describe('a row stored from the chain alone', () => {
        const chainOnly = makeAsset('123', 'Chain Only')

        beforeEach(() => {
            mocks.getAssetById.mockResolvedValue(chainOnly)
        })

        it('shows the stored row, then the one the backend refreshed', async () => {
            const refreshed = {
                ...chainOnly,
                peraMetadata: {
                    isDeleted: false,
                    verificationTier: 'verified',
                    logo: 'https://logo/123.png',
                },
            }
            let resolveRefresh: (asset: typeof refreshed) => void = () => {}
            mocks.batchEnqueue.mockReturnValue(
                new Promise(resolve => {
                    resolveRefresh = resolve
                }),
            )

            const { result } = renderHook(
                () => useSingleAssetDetailsQuery('123', mainnetScope),
                { wrapper: createWrapper(queryClient) },
            )

            await waitFor(() => expect(result.current.data).toEqual(chainOnly))
            expect(mocks.batchEnqueue).toHaveBeenCalledWith(
                '123',
                toScopeKey(mainnetScope),
            )

            resolveRefresh(refreshed)

            await waitFor(() => expect(result.current.data).toEqual(refreshed))
        })

        it('keeps the stored row when the refresh fails', async () => {
            mocks.batchEnqueue.mockRejectedValue(new Error('offline'))

            const { result } = renderHook(
                () => useSingleAssetDetailsQuery('123', mainnetScope),
                { wrapper: createWrapper(queryClient) },
            )

            await waitFor(() => expect(result.current.data).toEqual(chainOnly))
            await waitFor(() => expect(mocks.batchEnqueue).toHaveBeenCalled())
            expect(result.current.data).toEqual(chainOnly)
            expect(mocks.getAssetMetadata).not.toHaveBeenCalled()
        })

        it('leaves the native asset alone', async () => {
            mocks.getAssetById.mockResolvedValue(FAKE_NATIVE_ASSET)

            const { result } = renderHook(
                () =>
                    useSingleAssetDetailsQuery(
                        FAKE_NATIVE_ASSET.assetId,
                        mainnetScope,
                    ),
                { wrapper: createWrapper(queryClient) },
            )

            await waitFor(() => expect(result.current.isPending).toBe(false))
            expect(mocks.batchEnqueue).not.toHaveBeenCalled()
        })
    })

    it("returns the adapter's native asset when it is not in the DB yet", async () => {
        const { result } = renderHook(
            () =>
                useSingleAssetDetailsQuery(
                    FAKE_NATIVE_ASSET.assetId,
                    mainnetScope,
                ),
            { wrapper: createWrapper(queryClient) },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data).toBe(FAKE_NATIVE_ASSET)
        expect(mocks.batchEnqueue).not.toHaveBeenCalled()
        expect(mocks.getAssetMetadata).not.toHaveBeenCalled()
    })

    it('resolves a DB miss through the batch queue without the per-asset read', async () => {
        const bulkAsset = makeAsset('456', 'Bulk Asset')
        mocks.batchEnqueue.mockResolvedValue(bulkAsset)

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('456', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data).toEqual(bulkAsset)
        expect(mocks.batchEnqueue).toHaveBeenCalledWith(
            '456',
            toScopeKey(mainnetScope),
        )
        expect(mocks.getAssetMetadata).not.toHaveBeenCalled()
    })

    it("falls back to the adapter's per-asset read when the batch queue finds nothing", async () => {
        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data?.name).toBe('Adapter Asset')
        expect(mocks.getAssetMetadata).toHaveBeenCalledWith(
            { chainId: 'algorand', assetId: '123' },
            mainnetScope,
        )
    })

    it('skips DB and batch queue entirely with useDB=false and caches under the remote key', async () => {
        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('789', mainnetScope, false),
            { wrapper: createWrapper(queryClient) },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data?.name).toBe('Adapter Asset')
        expect(mocks.getAssetById).not.toHaveBeenCalled()
        expect(mocks.batchEnqueue).not.toHaveBeenCalled()
        expect(
            queryClient.getQueryData(
                getRemoteAssetDetailsQueryKey('789', {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const),
            ),
        ).toBeDefined()
    })

    it('handles loading state', () => {
        mocks.getAssetById.mockReturnValue(new Promise(() => {}))

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        expect(result.current.isLoading).toBe(true)
    })

    it('surfaces an adapter failure as a query error', async () => {
        mocks.getAssetMetadata.mockRejectedValue(new Error('adapter down'))

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error?.message).toBe('adapter down')
    })

    it('asks again for a failed lookup once the connection is back', async () => {
        mocks.getAssetMetadata.mockRejectedValueOnce(new Error('offline'))
        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            { wrapper: createWrapper(queryClient) },
        )
        await waitFor(() => expect(result.current.isError).toBe(true))

        const asset = makeAsset('123', 'Back Online')
        mocks.getAssetMetadata.mockResolvedValue(asset)
        act(() => {
            onlineManager.setOnline(false)
            onlineManager.setOnline(true)
        })

        await waitFor(() => expect(result.current.data).toEqual(asset))
    })

    it('serves a stored row for a chain this build has no adapter for', async () => {
        assetsChainAdapters.reset()
        const stored = makeAsset('123', 'Chain Only')
        mocks.getAssetById.mockResolvedValue(stored)

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            { wrapper: createWrapper(queryClient) },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.isError).toBe(false)
        expect(result.current.data).toEqual(stored)
    })

    it('ends in ChainAdapterNotRegisteredError on a DB miss when no adapter is registered', async () => {
        assetsChainAdapters.reset()

        const { result } = renderHook(
            () => useSingleAssetDetailsQuery('123', mainnetScope),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error).toBeInstanceOf(
            ChainAdapterNotRegisteredError,
        )
    })
})
