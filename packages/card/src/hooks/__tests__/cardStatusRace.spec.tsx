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
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const api = vi.hoisted(() => ({
    fetchCardStatus: vi.fn(),
    freezeCard: vi.fn(async () => {}),
    unfreezeCard: vi.fn(async () => {}),
}))
vi.mock('../../api/card', () => api)

import { CardStatus, type Card } from '../../models/card'
import { useCardStore } from '../../store'
import { useCardStatusQuery } from '../useCardStatusQuery'
import { useFreezeCardMutation } from '../useFreezeCardMutation'
import { useUnfreezeCardMutation } from '../useUnfreezeCardMutation'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const cardIn = (status: Card['status']): Card => ({
    id: 'card_1',
    panLast4: '1234',
    status,
})

describe('a status read running while the card is frozen or unfrozen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useCardStore.getState().resetState()
    })

    it.each([
        {
            useChange: useFreezeCardMutation,
            before: CardStatus.Active,
            after: CardStatus.Frozen,
        },
        {
            useChange: useUnfreezeCardMutation,
            before: CardStatus.Frozen,
            after: CardStatus.Active,
        },
    ])(
        'never puts $before back over $after',
        async ({ useChange, before, after }) => {
            let answerOldRead: (card: Card) => void = () => {}
            api.fetchCardStatus
                .mockImplementationOnce(
                    () =>
                        new Promise<Card>(resolve => {
                            answerOldRead = resolve
                        }),
                )
                .mockResolvedValue(cardIn(after))
            const queryClient = new QueryClient({
                defaultOptions: { queries: { retry: false } },
            })
            const { result } = renderHook(
                () => ({
                    status: useCardStatusQuery(SCOPE),
                    change: useChange(SCOPE),
                }),
                {
                    wrapper: ({ children }: { children: React.ReactNode }) => (
                        <QueryClientProvider client={queryClient}>
                            {children}
                        </QueryClientProvider>
                    ),
                },
            )
            await waitFor(() =>
                expect(api.fetchCardStatus).toHaveBeenCalledTimes(1),
            )

            await act(async () => {
                await result.current.change.mutateAsync()
            })
            await act(async () => answerOldRead(cardIn(before)))

            await waitFor(() =>
                expect(result.current.status.data?.status).toBe(after),
            )
            expect(useCardStore.getState().lastKnownStatus).toBe(after)
        },
    )
})
