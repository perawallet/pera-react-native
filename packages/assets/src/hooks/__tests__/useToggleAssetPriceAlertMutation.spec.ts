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
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useToggleAssetPriceAlertMutation } from '../useToggleAssetPriceAlertMutation'
import { toggleAssetPriceAlert } from '../../api'
import { updateAssetPeraMetadata } from '../../db'
import { createWrapper } from './test-utils'
import { QueryClient } from '@tanstack/react-query'
import { getAssetDetailsQueryKey, getAssetsQueryKey } from '../querykeys'
import { type PeraAsset, PeraAssetVerificationTier } from '../../models/assets'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'

// Algorand switches its Pera-backed capabilities off on BetaNet and custom
// nodes, the networks only a developer-mode override reaches.
vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useChainCapability: vi.fn(
        (chainId: string) =>
            chainId !== 'algorand' ||
            ['mainnet', 'testnet'].includes(capability.networkId),
    ),
}))

const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const ETHEREUM_SEPOLIA = { chainId: 'ethereum', networkId: 'sepolia' } as const

const buildAsset = (isPriceAlertEnabled: boolean): PeraAsset => ({
    assetId: '123',
    decimals: 0,
    creator: { address: '' },
    totalSupply: new Decimal(0),
    peraMetadata: {
        isDeleted: false,
        verificationTier: PeraAssetVerificationTier.unverified,
        isFavorited: false,
        isPriceAlertEnabled,
    },
})

vi.mock('../../api', () => ({
    toggleAssetPriceAlert: vi.fn(),
}))

vi.mock('../../db', () => ({
    updateAssetPeraMetadata: vi.fn(),
}))

const capability = vi.hoisted(() => ({ networkId: 'mainnet' }))

const mockToggleResponse = {
    is_enabled: true,
}

describe('useToggleAssetPriceAlertMutation', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        vi.clearAllMocks()
        capability.networkId = 'mainnet'
        queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                },
                mutations: {
                    retry: false,
                },
            },
        })
    })

    it.each([ALGORAND_MAINNET, ETHEREUM_SEPOLIA])(
        'calls toggleAssetPriceAlert with correct parameters when enabling for $chainId',
        async scope => {
            vi.mocked(toggleAssetPriceAlert).mockResolvedValue(
                mockToggleResponse,
            )

            const { result } = renderHook(
                () => useToggleAssetPriceAlertMutation({ scope }),
                {
                    wrapper: createWrapper(queryClient),
                },
            )

            result.current.toggleAssetPriceAlert({
                assetID: '123',
                deviceId: 'device-123',
                enabled: true,
            })

            await waitFor(() => {
                expect(result.current.isSuccess).toBe(true)
            })

            expect(toggleAssetPriceAlert).toHaveBeenCalledWith(
                expect.objectContaining({
                    assetID: '123',
                    deviceId: 'device-123',
                    enabled: true,
                    scope,
                }),
            )
        },
    )

    it('calls toggleAssetPriceAlert with correct parameters when disabling', async () => {
        vi.mocked(toggleAssetPriceAlert).mockResolvedValue(mockToggleResponse)

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_TESTNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: false,
        })

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true)
        })

        expect(toggleAssetPriceAlert).toHaveBeenCalledWith(
            expect.objectContaining({
                assetID: '123',
                deviceId: 'device-123',
                enabled: false,
                scope: ALGORAND_TESTNET,
            }),
        )
    })

    it('handles mutation error', async () => {
        const mockError = new Error('Network error')
        vi.mocked(toggleAssetPriceAlert).mockRejectedValue(mockError)

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(result.current.isError).toBe(true)
        })

        expect(result.current.error).toBe(mockError)
    })

    it('returns isLoading true while mutation is in progress', async () => {
        let resolvePromise: (value: typeof mockToggleResponse) => void
        const promise = new Promise<typeof mockToggleResponse>(resolve => {
            resolvePromise = resolve
        })
        vi.mocked(toggleAssetPriceAlert).mockReturnValue(promise)

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        expect(result.current.isLoading).toBe(false)

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(result.current.isLoading).toBe(true)
        })

        resolvePromise!(mockToggleResponse)

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true)
        })

        expect(result.current.isLoading).toBe(false)
    })

    it('writes the new value to the DB before the mutation resolves so background refetches see it', async () => {
        let resolvePromise: (value: typeof mockToggleResponse) => void
        const promise = new Promise<typeof mockToggleResponse>(resolve => {
            resolvePromise = resolve
        })
        vi.mocked(toggleAssetPriceAlert).mockReturnValue(promise)

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(updateAssetPeraMetadata).toHaveBeenCalledWith({
                assetId: '123',
                scope: ALGORAND_MAINNET,
                updates: { isPriceAlertEnabled: true },
            })
        })

        expect(result.current.isSuccess).toBe(false)

        resolvePromise!(mockToggleResponse)

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true)
        })
    })

    it('returns correct state when mutation is idle', () => {
        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        expect(result.current.isLoading).toBe(false)
        expect(result.current.isError).toBe(false)
        expect(result.current.isSuccess).toBe(false)
        expect(result.current.error).toBeNull()
    })

    it('optimistically updates the cached asset before the mutation resolves', async () => {
        const queryKey = getAssetDetailsQueryKey('123', ALGORAND_MAINNET)
        queryClient.setQueryData<PeraAsset>(queryKey, buildAsset(false))

        let resolvePromise: (value: typeof mockToggleResponse) => void
        const promise = new Promise<typeof mockToggleResponse>(resolve => {
            resolvePromise = resolve
        })
        vi.mocked(toggleAssetPriceAlert).mockReturnValue(promise)

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(
                queryClient.getQueryData<PeraAsset>(queryKey)?.peraMetadata
                    ?.isPriceAlertEnabled,
            ).toBe(true)
        })

        resolvePromise!(mockToggleResponse)

        await waitFor(() => {
            expect(result.current.isSuccess).toBe(true)
        })
    })

    it('rolls the cache back to its previous value when the mutation fails', async () => {
        const queryKey = getAssetDetailsQueryKey('123', ALGORAND_MAINNET)
        const original = buildAsset(false)
        queryClient.setQueryData<PeraAsset>(queryKey, original)

        vi.mocked(toggleAssetPriceAlert).mockRejectedValue(
            new Error('Network error'),
        )

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(result.current.isError).toBe(true)
        })

        expect(
            queryClient.getQueryData<PeraAsset>(queryKey)?.peraMetadata
                ?.isPriceAlertEnabled,
        ).toBe(false)
    })

    it('rolls the DB write back to the previous value when the mutation fails', async () => {
        const queryKey = getAssetDetailsQueryKey('123', ALGORAND_MAINNET)
        queryClient.setQueryData<PeraAsset>(queryKey, buildAsset(false))

        vi.mocked(toggleAssetPriceAlert).mockRejectedValue(
            new Error('Network error'),
        )

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(result.current.isError).toBe(true)
        })

        expect(updateAssetPeraMetadata).toHaveBeenNthCalledWith(1, {
            assetId: '123',
            scope: ALGORAND_MAINNET,
            updates: { isPriceAlertEnabled: true },
        })
        expect(updateAssetPeraMetadata).toHaveBeenNthCalledWith(2, {
            assetId: '123',
            scope: ALGORAND_MAINNET,
            updates: { isPriceAlertEnabled: false },
        })
    })

    it('keeps one toggle on the scope it started on when the scope changes mid-flight', async () => {
        let releaseWrite: () => void = () => {}
        vi.mocked(updateAssetPeraMetadata).mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    releaseWrite = resolve
                }),
        )
        vi.mocked(toggleAssetPriceAlert).mockRejectedValue(
            new Error('Network error'),
        )

        const { result, rerender } = renderHook(
            ({ scope }) => useToggleAssetPriceAlertMutation({ scope }),
            {
                initialProps: { scope: ALGORAND_MAINNET } as {
                    scope: typeof ALGORAND_MAINNET | typeof ALGORAND_TESTNET
                },
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })
        await waitFor(() => expect(updateAssetPeraMetadata).toHaveBeenCalled())
        rerender({ scope: ALGORAND_TESTNET })
        releaseWrite()

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(toggleAssetPriceAlert).toHaveBeenCalledWith(
            expect.objectContaining({ scope: ALGORAND_MAINNET }),
        )
        expect(updateAssetPeraMetadata).toHaveBeenNthCalledWith(
            2,
            expect.objectContaining({
                scope: ALGORAND_MAINNET,
                updates: { isPriceAlertEnabled: false },
            }),
        )
    })

    describe('toggleAssetPriceAlertAsync', () => {
        it('resolves only after the request, with the same scope and optimistic write', async () => {
            let resolveRequest: (
                value: typeof mockToggleResponse,
            ) => void = () => {}
            vi.mocked(toggleAssetPriceAlert).mockReturnValue(
                new Promise(resolve => {
                    resolveRequest = resolve
                }),
            )
            const { result } = renderHook(
                () =>
                    useToggleAssetPriceAlertMutation({
                        scope: ALGORAND_MAINNET,
                    }),
                { wrapper: createWrapper(queryClient) },
            )
            let isSettled = false

            const toggled = result.current
                .toggleAssetPriceAlertAsync({
                    assetID: '123',
                    deviceId: 'device-123',
                    enabled: true,
                })
                .then(() => {
                    isSettled = true
                })
            await waitFor(() =>
                expect(updateAssetPeraMetadata).toHaveBeenCalledWith({
                    assetId: '123',
                    scope: ALGORAND_MAINNET,
                    updates: { isPriceAlertEnabled: true },
                }),
            )

            expect(isSettled).toBe(false)
            resolveRequest(mockToggleResponse)
            await toggled

            expect(isSettled).toBe(true)
            expect(toggleAssetPriceAlert).toHaveBeenCalledWith(
                expect.objectContaining({
                    assetID: '123',
                    deviceId: 'device-123',
                    enabled: true,
                    scope: ALGORAND_MAINNET,
                }),
            )
        })

        it('rejects with the error and rolls the cache and DB back when the request fails', async () => {
            const queryKey = getAssetDetailsQueryKey('123', ALGORAND_MAINNET)
            queryClient.setQueryData<PeraAsset>(queryKey, buildAsset(false))
            const mockError = new Error('Network error')
            vi.mocked(toggleAssetPriceAlert).mockRejectedValue(mockError)
            const { result } = renderHook(
                () =>
                    useToggleAssetPriceAlertMutation({
                        scope: ALGORAND_MAINNET,
                    }),
                { wrapper: createWrapper(queryClient) },
            )

            await expect(
                result.current.toggleAssetPriceAlertAsync({
                    assetID: '123',
                    deviceId: 'device-123',
                    enabled: true,
                }),
            ).rejects.toBe(mockError)

            expect(
                queryClient.getQueryData<PeraAsset>(queryKey)?.peraMetadata
                    ?.isPriceAlertEnabled,
            ).toBe(false)
            expect(updateAssetPeraMetadata).toHaveBeenNthCalledWith(2, {
                assetId: '123',
                scope: ALGORAND_MAINNET,
                updates: { isPriceAlertEnabled: false },
            })
        })
    })

    it('invalidates the asset list cache on success so list views refetch', async () => {
        vi.mocked(toggleAssetPriceAlert).mockResolvedValue(mockToggleResponse)

        const listKey = getAssetsQueryKey(['123'], ALGORAND_MAINNET)
        queryClient.setQueryData<PeraAsset[]>(listKey, [buildAsset(false)])

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true)
        })
    })

    it('invalidates the asset list cache on error so the rolled-back value is read', async () => {
        const detailsKey = getAssetDetailsQueryKey('123', ALGORAND_MAINNET)
        queryClient.setQueryData<PeraAsset>(detailsKey, buildAsset(false))

        const listKey = getAssetsQueryKey(['123'], ALGORAND_MAINNET)
        queryClient.setQueryData<PeraAsset[]>(listKey, [buildAsset(false)])

        vi.mocked(toggleAssetPriceAlert).mockRejectedValue(
            new Error('Network error'),
        )

        const { result } = renderHook(
            () => useToggleAssetPriceAlertMutation({ scope: ALGORAND_MAINNET }),
            {
                wrapper: createWrapper(queryClient),
            },
        )

        result.current.toggleAssetPriceAlert({
            assetID: '123',
            deviceId: 'device-123',
            enabled: true,
        })

        await waitFor(() => {
            expect(result.current.isError).toBe(true)
        })

        expect(queryClient.getQueryState(listKey)?.isInvalidated).toBe(true)
    })

    it.each(['betanet', 'custom'])(
        'reports isUnavailableOnNetwork true on %s',
        network => {
            capability.networkId = network

            const { result } = renderHook(
                () =>
                    useToggleAssetPriceAlertMutation({
                        scope: { chainId: 'algorand', networkId: network },
                    }),
                { wrapper: createWrapper(queryClient) },
            )

            expect(result.current.isUnavailableOnNetwork).toBe(true)
            expect(useChainCapability).toHaveBeenCalledWith(
                'algorand',
                'priceAlerts',
            )
        },
    )

    it.each(['mainnet', 'testnet'])(
        'reports isUnavailableOnNetwork false on %s',
        network => {
            capability.networkId = network

            const { result } = renderHook(
                () =>
                    useToggleAssetPriceAlertMutation({
                        scope: { chainId: 'algorand', networkId: network },
                    }),
                { wrapper: createWrapper(queryClient) },
            )

            expect(result.current.isUnavailableOnNetwork).toBe(false)
        },
    )
})
