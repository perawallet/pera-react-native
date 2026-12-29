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
import { act, renderHook, waitFor } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import React from 'react'

const { fetchCardStatus, orderCard } = vi.hoisted(() => ({
    fetchCardStatus: vi.fn(),
    orderCard: vi.fn(),
}))
vi.mock('../../api/card', async () => ({
    ...(await vi.importActual('../../api/card')),
    fetchCardStatus,
    orderCard,
}))

const { fetchUser } = vi.hoisted(() => ({ fetchUser: vi.fn() }))
vi.mock('../../api/user', async () => ({
    ...(await vi.importActual('../../api/user')),
    fetchUser,
}))

import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    CARD_ISSUING_DELAYED_AFTER_MS,
    useCardIssuance,
    CardIssuanceState,
} from '../useCardIssuance'
import { CardStatus, CardType, VerificationState } from '../../models'
import type { Card } from '../../models'

const SCOPES: ChainScope[] = [
    { chainId: 'algorand', networkId: 'testnet' } as const,
    { chainId: 'ethereum', networkId: 'sepolia' },
]

const ACTIVE_CARD: Card = {
    id: 'card-1',
    panLast4: '2234',
    status: CardStatus.Active,
    type: CardType.Virtual,
    orderedAt: '2026-07-29T10:00:00Z',
}

const user = (verificationState: VerificationState) => ({
    id: 'baanx-user-1',
    verificationState,
})

/** A ky-shaped rejection whose body getCardApiError can read. */
const baanxError = (status: number, body: Record<string, unknown>) => ({
    data: body,
    response: { status },
})

describe.each(SCOPES)('useCardIssuance ($chainId)', SCOPE => {
    let queryClient: QueryClient

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
                mutations: { retry: false },
            },
        })
        vi.clearAllMocks()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )

    it('auto-orders exactly once when VERIFIED with no card, then lands READY once the refetched status shows the card', async () => {
        let isOrdered = false
        fetchCardStatus.mockImplementation(async () =>
            isOrdered ? ACTIVE_CARD : null,
        )
        fetchUser.mockResolvedValue(user(VerificationState.Verified))
        orderCard.mockImplementation(async () => {
            isOrdered = true
        })

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Ready),
        )
        expect(orderCard).toHaveBeenCalledTimes(1)
    })

    it('two instances mounted in the same commit share a single order attempt', async () => {
        let isOrdered = false
        fetchCardStatus.mockImplementation(async () =>
            isOrdered ? ACTIVE_CARD : null,
        )
        fetchUser.mockResolvedValue(user(VerificationState.Verified))
        orderCard.mockImplementation(async () => {
            isOrdered = true
        })

        const { result } = renderHook(
            () => ({
                first: useCardIssuance(SCOPE),
                second: useCardIssuance(SCOPE),
            }),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.first.state).toBe(CardIssuanceState.Ready),
        )
        expect(result.current.second.state).toBe(CardIssuanceState.Ready)
        expect(orderCard).toHaveBeenCalledTimes(1)
    })

    it('waits without ordering while verification is PENDING', async () => {
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockResolvedValue(user(VerificationState.Pending))

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(
                CardIssuanceState.VerificationPending,
            ),
        )
        expect(orderCard).not.toHaveBeenCalled()
    })

    it('keeps watching the verification after a failed read', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        try {
            fetchCardStatus.mockResolvedValue(null)
            fetchUser
                .mockResolvedValueOnce(user(VerificationState.Pending))
                .mockRejectedValueOnce(new Error('offline'))
                .mockResolvedValue(user(VerificationState.Rejected))
            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await waitFor(() =>
                expect(result.current.state).toBe(
                    CardIssuanceState.VerificationPending,
                ),
            )

            await act(() => vi.advanceTimersByTimeAsync(31_000))

            expect(result.current.state).toBe(
                CardIssuanceState.VerificationRejected,
            )
        } finally {
            vi.useRealTimers()
        }
    })

    it('REJECTED verification is terminal and never orders', async () => {
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockResolvedValue(user(VerificationState.Rejected))

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(
                CardIssuanceState.VerificationRejected,
            ),
        )
        expect(orderCard).not.toHaveBeenCalled()
    })

    it('a not-verified refusal falls back to the pending view, refreshes the user cache, and does not re-fire in the same verified window', async () => {
        fetchCardStatus.mockResolvedValue(null)
        // The cached VERIFIED is stale: the order endpoint keeps refusing.
        fetchUser.mockResolvedValue(user(VerificationState.Verified))
        orderCard.mockRejectedValue(
            baanxError(403, { message: 'Account has not been verified' }),
        )

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(
                CardIssuanceState.VerificationPending,
            ),
        )
        // The refusal invalidated the user query (initial fetch + refetch).
        await waitFor(() =>
            expect(fetchUser.mock.calls.length).toBeGreaterThanOrEqual(2),
        )
        expect(orderCard).toHaveBeenCalledTimes(1)
        // Still VERIFIED in cache, still no card: the window's attempt is
        // spent, so no storm of retries.
        expect(result.current.state).toBe(CardIssuanceState.VerificationPending)
    })

    it('a real order failure surfaces ORDER_FAILED and retryOrder fires a fresh attempt', async () => {
        let isOrdered = false
        fetchCardStatus.mockImplementation(async () =>
            isOrdered ? ACTIVE_CARD : null,
        )
        fetchUser.mockResolvedValue(user(VerificationState.Verified))
        orderCard.mockRejectedValueOnce(
            baanxError(500, { message: 'Internal error' }),
        )
        orderCard.mockImplementation(async () => {
            isOrdered = true
        })

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.OrderFailed),
        )

        result.current.retryOrder()

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Ready),
        )
        expect(orderCard).toHaveBeenCalledTimes(2)
    })

    it("doesn't let a failed order on one network block the order on another", async () => {
        const otherScope: ChainScope = { ...SCOPE, networkId: 'other-net' }
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockResolvedValue(user(VerificationState.Verified))
        orderCard.mockRejectedValueOnce(
            baanxError(500, { message: 'Internal error' }),
        )
        orderCard.mockResolvedValue(undefined)
        const { result, rerender } = renderHook(
            ({ scope }) => useCardIssuance(scope),
            { wrapper, initialProps: { scope: SCOPE } },
        )
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.OrderFailed),
        )

        rerender({ scope: otherScope })

        await waitFor(() => expect(orderCard).toHaveBeenCalledTimes(2))
        expect(orderCard).toHaveBeenLastCalledWith({ scope: otherScope })
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Issuing),
        )
    })

    it('holds the order back and reports TAX_ID_REQUIRED while no tax ID is on file', async () => {
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockResolvedValue({
            ...user(VerificationState.Verified),
            hasTin: false,
        })

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.TaxIdRequired),
        )
        expect(orderCard).not.toHaveBeenCalled()
    })

    it('a tax ID refusal shows TAX_ID_REQUIRED, and retryOrder orders once the tax ID is added', async () => {
        let isOrdered = false
        let hasTin = true
        fetchCardStatus.mockImplementation(async () =>
            isOrdered ? ACTIVE_CARD : null,
        )
        fetchUser.mockImplementation(async () => ({
            ...user(VerificationState.Verified),
            hasTin,
        }))
        orderCard.mockImplementationOnce(async () => {
            // Baanx's record disagreed with the cached user: no tax ID.
            hasTin = false
            throw baanxError(400, { message: 'User tax ID was not set' })
        })
        orderCard.mockImplementation(async () => {
            isOrdered = true
        })

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.OrderFailed),
        )
        await queryClient.invalidateQueries()
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.TaxIdRequired),
        )

        hasTin = true
        await queryClient.invalidateQueries()
        result.current.retryOrder()

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Ready),
        )
        expect(orderCard).toHaveBeenCalledTimes(2)
    })

    it('orders as usual when Baanx omits hasTin', async () => {
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockResolvedValue({
            ...user(VerificationState.Verified),
            hasTin: null,
        })
        orderCard.mockResolvedValue(undefined)

        renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() => expect(orderCard).toHaveBeenCalledTimes(1))
    })

    it('an existing card is READY and the dashboard never fetches the user', async () => {
        fetchCardStatus.mockResolvedValue(ACTIVE_CARD)

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Ready),
        )
        expect(fetchUser).not.toHaveBeenCalled()
        expect(orderCard).not.toHaveBeenCalled()
    })

    it('a provisioning (PENDING) card reports ISSUING', async () => {
        fetchCardStatus.mockResolvedValue({
            ...ACTIVE_CARD,
            status: CardStatus.Pending,
        })

        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })

        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Issuing),
        )
        expect(orderCard).not.toHaveBeenCalled()
    })

    it('reports a failed card read as UNAVAILABLE until a retry succeeds', async () => {
        fetchCardStatus.mockRejectedValueOnce(new Error('503'))
        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Unavailable),
        )

        const reply = Promise.withResolvers<Card>()
        fetchCardStatus.mockReturnValue(reply.promise)
        act(() => result.current.retryRead())
        await waitFor(() => expect(result.current.isRetryingRead).toBe(true))
        expect(result.current.state).toBe(CardIssuanceState.Unavailable)

        reply.resolve(ACTIVE_CARD)
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Ready),
        )
    })

    it('reports a failed user read as UNAVAILABLE, not as a pending verification', async () => {
        fetchCardStatus.mockResolvedValue(null)
        fetchUser.mockRejectedValueOnce(new Error('503'))
        const { result } = renderHook(() => useCardIssuance(SCOPE), { wrapper })
        await waitFor(() =>
            expect(result.current.state).toBe(CardIssuanceState.Unavailable),
        )

        fetchUser.mockResolvedValue(user(VerificationState.Pending))
        act(() => result.current.retryRead())
        await waitFor(() =>
            expect(result.current.state).toBe(
                CardIssuanceState.VerificationPending,
            ),
        )
    })

    it('is UNAVAILABLE, not loading, while the first read waits for a connection', async () => {
        onlineManager.setOnline(false)
        try {
            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            expect(result.current.state).toBe(CardIssuanceState.Unavailable)
        } finally {
            onlineManager.setOnline(true)
        }
    })

    describe('when no card shows up', () => {
        beforeEach(() => {
            vi.useFakeTimers({ shouldAdvanceTime: true })
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        it('offers to order again once an accepted order has shown no card for too long', async () => {
            // Baanx answered the order, but no card ever appears.
            fetchCardStatus.mockResolvedValue(null)
            fetchUser.mockResolvedValue(user(VerificationState.Verified))
            orderCard.mockResolvedValue(undefined)

            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Issuing),
            )
            await act(async () => {
                await vi.advanceTimersByTimeAsync(
                    CARD_ISSUING_DELAYED_AFTER_MS - 10_000,
                )
            })
            expect(result.current.state).toBe(CardIssuanceState.Issuing)

            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000)
            })
            expect(result.current.state).toBe(CardIssuanceState.IssuingDelayed)

            act(() => {
                result.current.retryOrder()
            })
            await waitFor(() => expect(orderCard).toHaveBeenCalledTimes(2))
            // A fresh order starts a fresh wait.
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Issuing),
            )
        })

        it('reaches READY when the retried order finds the card', async () => {
            let hasCard = false
            fetchCardStatus.mockImplementation(async () =>
                hasCard ? ACTIVE_CARD : null,
            )
            fetchUser.mockResolvedValue(user(VerificationState.Verified))
            orderCard
                .mockResolvedValueOnce(undefined)
                .mockImplementation(async () => {
                    hasCard = true
                })

            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await act(async () => {
                await vi.advanceTimersByTimeAsync(CARD_ISSUING_DELAYED_AFTER_MS)
            })
            await waitFor(() =>
                expect(result.current.state).toBe(
                    CardIssuanceState.IssuingDelayed,
                ),
            )

            act(() => {
                result.current.retryOrder()
            })

            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Ready),
            )
        })

        it('keeps the accepted order alive when a Try Again fails', async () => {
            let hasCard = false
            fetchCardStatus.mockImplementation(async () =>
                hasCard ? ACTIVE_CARD : null,
            )
            fetchUser.mockResolvedValue(user(VerificationState.Verified))
            orderCard
                .mockResolvedValueOnce(undefined)
                .mockRejectedValueOnce(
                    baanxError(500, { message: 'Internal error' }),
                )

            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await act(async () => {
                await vi.advanceTimersByTimeAsync(CARD_ISSUING_DELAYED_AFTER_MS)
            })
            await waitFor(() =>
                expect(result.current.state).toBe(
                    CardIssuanceState.IssuingDelayed,
                ),
            )
            act(() => {
                result.current.retryOrder()
            })
            await waitFor(() => expect(orderCard).toHaveBeenCalledTimes(2))

            // The first order still stands: no failure shown, and the poll
            // picks up the card once Baanx issues it.
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Issuing),
            )
            hasCard = true
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000)
            })
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Ready),
            )
        })

        it('reads the status again at the deadline before offering a retry', async () => {
            // No order attempt, so nothing polls the status on its own.
            fetchCardStatus.mockResolvedValue(null)
            fetchUser.mockResolvedValue(user(VerificationState.Verified))
            orderCard.mockResolvedValue(undefined)
            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Issuing),
            )
            // A card issued while the app wasn't looking shows up on that read.
            fetchCardStatus.mockResolvedValue(ACTIVE_CARD)

            await act(async () => {
                await vi.advanceTimersByTimeAsync(CARD_ISSUING_DELAYED_AFTER_MS)
            })

            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Ready),
            )
        })

        it('keeps waiting while an order is still in flight', async () => {
            fetchCardStatus.mockResolvedValue(null)
            fetchUser.mockResolvedValue(user(VerificationState.Verified))
            orderCard.mockReturnValue(new Promise(() => {}))

            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await waitFor(() => expect(orderCard).toHaveBeenCalledTimes(1))
            await act(async () => {
                await vi.advanceTimersByTimeAsync(
                    CARD_ISSUING_DELAYED_AFTER_MS * 2,
                )
            })

            expect(result.current.state).toBe(CardIssuanceState.Issuing)
        })

        it('never gives up on a card Baanx is still provisioning', async () => {
            fetchCardStatus.mockResolvedValue({
                ...ACTIVE_CARD,
                status: CardStatus.Pending,
            })

            const { result } = renderHook(() => useCardIssuance(SCOPE), {
                wrapper,
            })
            await waitFor(() =>
                expect(result.current.state).toBe(CardIssuanceState.Issuing),
            )
            await act(async () => {
                await vi.advanceTimersByTimeAsync(
                    CARD_ISSUING_DELAYED_AFTER_MS * 2,
                )
            })

            expect(result.current.state).toBe(CardIssuanceState.Issuing)
        })
    })
})
