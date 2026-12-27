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
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    escrowCardOwner: null as string | null,
    escrowScope: undefined as unknown,
    getPendingWithdrawal: vi.fn(),
    getWaitTimeSeconds: vi.fn(),
}))
vi.mock('../../store', () => ({
    useCardStore: (
        selector: (state: { escrowCardOwner: string | null }) => unknown,
    ) => selector({ escrowCardOwner: mocks.escrowCardOwner }),
}))
vi.mock('../useEscrowWithdrawal', () => ({
    useEscrowWithdrawal: (scope: unknown) => {
        mocks.escrowScope = scope
        return {
            getPendingWithdrawal: mocks.getPendingWithdrawal,
            getWaitTimeSeconds: mocks.getWaitTimeSeconds,
        }
    },
}))

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useCardPendingWithdrawalQuery } from '../useCardPendingWithdrawalQuery'
import { CardEscrowNotConfiguredError } from '../../api/escrow'

const SCOPE: ChainScope = { chainId: 'ethereum', networkId: 'sepolia' }

const PENDING = {
    card: 'CARD',
    recipient: 'OWNER',
    asset: '10458941',
    amount: 100_000n,
    createdAt: 1_700_000_000,
    nonce: 0n,
}

describe('useCardPendingWithdrawalQuery', () => {
    let queryClient: QueryClient
    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: { queries: { retry: false } },
        })
        vi.clearAllMocks()
        mocks.escrowCardOwner = 'OWNER'
        mocks.getPendingWithdrawal.mockResolvedValue(PENDING)
        mocks.getWaitTimeSeconds.mockResolvedValue(20)
    })
    afterEach(() => onlineManager.setOnline(true))

    const renderPending = async () => {
        const rendered = renderHook(
            () => useCardPendingWithdrawalQuery(SCOPE),
            { wrapper },
        )
        await waitFor(() =>
            expect(mocks.getPendingWithdrawal).toHaveBeenCalled(),
        )
        await waitFor(() =>
            expect(rendered.result.current.isLoading).toBe(false),
        )
        return rendered
    }

    it('reads the pending request and the wait time for the stored owner', async () => {
        const { result } = renderHook(
            () => useCardPendingWithdrawalQuery(SCOPE),
            {
                wrapper,
            },
        )

        await waitFor(() => expect(result.current.pending).not.toBeNull())
        expect(result.current.pending).toEqual(PENDING)
        expect(result.current.waitTimeSeconds).toBe(20)
        expect(mocks.getPendingWithdrawal).toHaveBeenCalledWith('OWNER')
        expect(mocks.escrowScope).toEqual(SCOPE)
    })

    it('stays idle with no owner to look up', () => {
        mocks.escrowCardOwner = null

        const { result } = renderHook(
            () => useCardPendingWithdrawalQuery(SCOPE),
            {
                wrapper,
            },
        )

        expect(mocks.getPendingWithdrawal).not.toHaveBeenCalled()
        expect(result.current.pending).toBeNull()
        expect(result.current.isLoading).toBe(false)
        expect(result.current.isUnavailable).toBe(false)
    })

    it.each(['getPendingWithdrawal', 'getWaitTimeSeconds'] as const)(
        'is unavailable, not empty, until a failed %s is retried',
        async read => {
            mocks[read].mockRejectedValueOnce(new Error('algod down'))
            const { result } = renderHook(
                () => useCardPendingWithdrawalQuery(SCOPE),
                { wrapper },
            )
            await waitFor(() => expect(result.current.isUnavailable).toBe(true))

            result.current.refetch()

            await waitFor(() => expect(result.current.pending).toEqual(PENDING))
            expect(result.current.isUnavailable).toBe(false)
        },
    )

    it('stops reading as empty once a re-read of an empty result fails', async () => {
        mocks.getPendingWithdrawal.mockResolvedValueOnce(null)
        const { result } = await renderPending()
        expect(result.current.isUnavailable).toBe(false)

        mocks.getPendingWithdrawal.mockRejectedValueOnce(
            new Error('algod down'),
        )
        await result.current.invalidate()
        await waitFor(() => expect(result.current.isUnavailable).toBe(true))

        result.current.refetch()
        await waitFor(() => expect(result.current.pending).toEqual(PENDING))
        expect(result.current.isUnavailable).toBe(false)
    })

    it('stops reading as empty while offline holds the re-read back', async () => {
        mocks.getPendingWithdrawal.mockResolvedValueOnce(null)
        const { result } = await renderPending()

        onlineManager.setOnline(false)
        await result.current.invalidate()

        await waitFor(() => expect(result.current.isUnavailable).toBe(true))
    })

    it('is loading, not empty, while an empty result is re-read', async () => {
        mocks.getPendingWithdrawal.mockResolvedValueOnce(null)
        const { result } = await renderPending()
        let land = (_: typeof PENDING) => {}
        mocks.getPendingWithdrawal.mockReturnValueOnce(
            new Promise(resolve => {
                land = resolve
            }),
        )

        void result.current.invalidate()
        await waitFor(() => expect(result.current.isLoading).toBe(true))
        expect(result.current.isUnavailable).toBe(false)

        land(PENDING)
        await waitFor(() => expect(result.current.pending).toEqual(PENDING))
        expect(result.current.isLoading).toBe(false)
    })

    it('keeps showing an open request when a re-read fails', async () => {
        const { result } = await renderPending()

        mocks.getPendingWithdrawal.mockRejectedValueOnce(
            new Error('algod down'),
        )
        await result.current.invalidate()

        await waitFor(() =>
            expect(mocks.getPendingWithdrawal).toHaveBeenCalledTimes(2),
        )
        expect(result.current.pending).toEqual(PENDING)
        expect(result.current.isUnavailable).toBe(false)
    })

    // A build without chain ids has no contract to ask, which is not an
    // error state the overview should surface.
    it('reads an unconfigured escrow as nothing pending', async () => {
        mocks.getPendingWithdrawal.mockRejectedValue(
            new CardEscrowNotConfiguredError(),
        )

        const { result } = renderHook(
            () => useCardPendingWithdrawalQuery(SCOPE),
            {
                wrapper,
            },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(result.current.pending).toBeNull()
        expect(result.current.waitTimeSeconds).toBeNull()
    })
})
