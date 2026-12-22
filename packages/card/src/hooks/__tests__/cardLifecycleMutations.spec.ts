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
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
    QueryClient,
    QueryClientProvider,
    onlineManager,
} from '@tanstack/react-query'
import { mutationDefaults } from '@perawallet/wallet-core-shared'
import React from 'react'

const api = vi.hoisted(() => ({
    freezeCard: vi.fn(),
    unfreezeCard: vi.fn(),
}))
vi.mock('../../api/card', () => api)

import { useFreezeCardMutation } from '../useFreezeCardMutation'
import { useUnfreezeCardMutation } from '../useUnfreezeCardMutation'
import { cardQueryKeys } from '../querykeys'
import { CardStatus, type Card } from '../../models/card'
import { useCardStore } from '../../store'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

let queryClient: QueryClient
const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(QueryClientProvider, { client: queryClient }, children)

describe('card lifecycle mutation hooks', () => {
    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
                mutations: { retry: false },
            },
        })
        vi.clearAllMocks()
        api.freezeCard.mockResolvedValue(undefined)
        api.unfreezeCard.mockResolvedValue(undefined)
    })

    afterEach(() => {
        onlineManager.setOnline(true)
    })

    it.each([SCOPE, { chainId: 'ethereum', networkId: 'sepolia' } as const])(
        'useFreezeCardMutation freezes and invalidates card status ($chainId)',
        async scope => {
            const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
            const { result } = renderHook(() => useFreezeCardMutation(scope), {
                wrapper,
            })

            result.current.mutate()

            await waitFor(() => expect(result.current.isSuccess).toBe(true))
            expect(api.freezeCard).toHaveBeenCalledWith({ scope })
            expect(invalidate).toHaveBeenCalledWith(
                expect.objectContaining({
                    queryKey: expect.arrayContaining(['card', 'status']),
                }),
            )
        },
    )

    it('useUnfreezeCardMutation unfreezes and invalidates card status', async () => {
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { result } = renderHook(() => useUnfreezeCardMutation(SCOPE), {
            wrapper,
        })

        result.current.mutate()

        await waitFor(() => expect(result.current.isSuccess).toBe(true))
        expect(api.unfreezeCard).toHaveBeenCalledWith({ scope: SCOPE })
        expect(invalidate).toHaveBeenCalledWith(
            expect.objectContaining({
                queryKey: expect.arrayContaining(['card', 'status']),
            }),
        )
    })

    it('useFreezeCardMutation marks the cached card frozen on success', async () => {
        const key = cardQueryKeys.status(SCOPE)
        queryClient.setQueryData<Card>(key, {
            status: CardStatus.Active,
        } as Card)
        const { result } = renderHook(() => useFreezeCardMutation(SCOPE), {
            wrapper,
        })

        result.current.mutate()

        await waitFor(() => expect(result.current.isSuccess).toBe(true))
        expect(queryClient.getQueryData<Card>(key)?.status).toBe(
            CardStatus.Frozen,
        )
    })

    it('useUnfreezeCardMutation clears the frozen state on success', async () => {
        const key = cardQueryKeys.status(SCOPE)
        queryClient.setQueryData<Card>(key, {
            status: CardStatus.Frozen,
        } as Card)
        const { result } = renderHook(() => useUnfreezeCardMutation(SCOPE), {
            wrapper,
        })

        result.current.mutate()

        await waitFor(() => expect(result.current.isSuccess).toBe(true))
        expect(queryClient.getQueryData<Card>(key)?.status).toBe(
            CardStatus.Active,
        )
    })

    it.each([
        [useFreezeCardMutation, CardStatus.Active, CardStatus.Frozen],
        [useUnfreezeCardMutation, CardStatus.Frozen, CardStatus.Active],
    ])(
        'remembers the new status when the card itself cannot be read (%o)',
        async (useMutationHook, before, after) => {
            useCardStore.getState().setCardSnapshot({
                cardId: 'card_1',
                status: before,
                panLast4: '1234',
            })
            const { result } = renderHook(() => useMutationHook(SCOPE), {
                wrapper,
            })

            result.current.mutate()

            await waitFor(() => expect(result.current.isSuccess).toBe(true))
            expect(useCardStore.getState()).toMatchObject({
                cardId: 'card_1',
                lastKnownStatus: after,
                lastKnownPanLast4: '1234',
            })
        },
    )

    it('useFreezeCardMutation surfaces the error and skips status invalidation on failure', async () => {
        api.freezeCard.mockRejectedValue(new Error('freeze failed'))
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { result } = renderHook(() => useFreezeCardMutation(SCOPE), {
            wrapper,
        })

        result.current.mutate()

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error?.message).toBe('freeze failed')
        expect(invalidate).not.toHaveBeenCalled()
    })

    it('useUnfreezeCardMutation surfaces the error and skips status invalidation on failure', async () => {
        api.unfreezeCard.mockRejectedValue(new Error('unfreeze failed'))
        const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
        const { result } = renderHook(() => useUnfreezeCardMutation(SCOPE), {
            wrapper,
        })

        result.current.mutate()

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error?.message).toBe('unfreeze failed')
        expect(invalidate).not.toHaveBeenCalled()
    })

    // OFF-004: offline, freezing must fail fast rather than pause and silently
    // auto-resume when connectivity returns.
    it('useFreezeCardMutation rejects promptly offline instead of pausing', async () => {
        queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
                mutations: { ...mutationDefaults, retry: false },
            },
        })
        onlineManager.setOnline(false)
        api.freezeCard.mockRejectedValue(new Error('Network request failed'))

        const { result } = renderHook(() => useFreezeCardMutation(SCOPE), {
            wrapper,
        })
        result.current.mutate()

        await waitFor(() => expect(result.current.isError).toBe(true))
        // networkMode:'always' ran the mutationFn (which rejected) instead of
        // pausing while offline — proving fail-fast, not pause-and-resume.
        expect(api.freezeCard).toHaveBeenCalled()
        expect(queryClient.getMutationCache().getAll()[0]?.state.isPaused).toBe(
            false,
        )
    })
})
