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
import { renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

const { fetchFundingAddressLink } = vi.hoisted(() => ({
    fetchFundingAddressLink: vi.fn(),
}))
vi.mock('../../api/card-creation', async importOriginal => ({
    ...(await importOriginal<object>()),
    fetchFundingAddressLink,
}))

const { fetchUser } = vi.hoisted(() => ({ fetchUser: vi.fn() }))
vi.mock('../../api/user', () => ({ fetchUser }))

const { mockRestoreEscrowCard } = vi.hoisted(() => ({
    mockRestoreEscrowCard: vi.fn(),
}))
vi.mock('../../store', () => ({
    useCardStore: {
        getState: () => ({ restoreEscrowCard: mockRestoreEscrowCard }),
    },
}))

import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import { CardUserUnavailableError } from '../../api/card-creation'
import { CardOwnerMismatchError } from '../../api/escrow'
import { registerFakeCardAdapter } from '../../__tests__/fakeCardAdapter'
import { useRestoreEscrowCardMutation } from '../useRestoreEscrowCardMutation'

const SCOPES: ChainScope[] = [
    { chainId: 'algorand', networkId: 'mainnet' } as const,
    { chainId: 'ethereum', networkId: 'sepolia' },
]

describe.each(SCOPES)('useRestoreEscrowCardMutation ($chainId)', SCOPE => {
    let queryClient: QueryClient

    beforeEach(() => {
        queryClient = new QueryClient({
            defaultOptions: {
                queries: { retry: false },
                mutations: { retry: false },
            },
        })
        vi.clearAllMocks()
        fetchUser.mockResolvedValue({ id: 'baanx-user-1' })
        registerFakeCardAdapter({
            chainId: SCOPE.chainId,
            cardOwnerOf: async () => 'OWNER',
        })
    })

    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )

    it('restores the card linked to one of the addresses, even when another lookup fails', async () => {
        fetchFundingAddressLink.mockImplementation(
            async ({ address }: { address: string }) => {
                if (address === 'BROKEN') throw new Error('network')
                if (address === 'OWNER') {
                    return { state: 'linked_to_caller', cardAddress: 'CARD1' }
                }
                return { state: 'unlinked', cardAddress: null }
            },
        )
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            {
                wrapper,
            },
        )

        await expect(
            result.current.mutateAsync(['OTHER', 'BROKEN', 'OWNER']),
        ).resolves.toBe('CARD1')
        expect(fetchFundingAddressLink).toHaveBeenCalledWith({
            scope: SCOPE,
            address: 'OWNER',
            baanxUserId: 'baanx-user-1',
        })
        expect(mockRestoreEscrowCard).toHaveBeenCalledWith({
            cardAddress: 'CARD1',
            ownerAddress: 'OWNER',
            scope: SCOPE,
        })
    })

    it.each(['SOMEONE_ELSE', null])(
        'stores nothing when the linked card has on-chain owner %s',
        async owner => {
            registerFakeCardAdapter({
                chainId: SCOPE.chainId,
                cardOwnerOf: async () => owner,
            })
            fetchFundingAddressLink.mockResolvedValue({
                state: 'linked_to_caller',
                cardAddress: 'CARD1',
            })
            const { result } = renderHook(
                () => useRestoreEscrowCardMutation(SCOPE),
                {
                    wrapper,
                },
            )

            await expect(
                result.current.mutateAsync(['OWNER']),
            ).rejects.toBeInstanceOf(CardOwnerMismatchError)
            expect(mockRestoreEscrowCard).not.toHaveBeenCalled()
        },
    )

    it('surfaces a failed owner read as itself, not as a mismatch', async () => {
        registerFakeCardAdapter({
            chainId: SCOPE.chainId,
            cardOwnerOf: async () => {
                throw new Error('algod unavailable')
            },
        })
        fetchFundingAddressLink.mockResolvedValue({
            state: 'linked_to_caller',
            cardAddress: 'CARD1',
        })
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            { wrapper },
        )

        const error = await result.current
            .mutateAsync(['OWNER'])
            .catch((caught: unknown) => caught)
        expect(error).not.toBeInstanceOf(CardOwnerMismatchError)
        expect(error).toEqual(new Error('algod unavailable'))
        expect(mockRestoreEscrowCard).not.toHaveBeenCalled()
    })

    it('restores nothing when no address holds a card for this user', async () => {
        fetchFundingAddressLink.mockImplementation(
            async ({ address }: { address: string }) =>
                address === 'LINKED_NO_CARD'
                    ? { state: 'linked_to_caller', cardAddress: null }
                    : { state: 'linked_to_other', cardAddress: null },
        )
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            {
                wrapper,
            },
        )

        await expect(
            result.current.mutateAsync(['LINKED_NO_CARD', 'SOMEONE_ELSE']),
        ).resolves.toBeNull()
        expect(mockRestoreEscrowCard).not.toHaveBeenCalled()
    })

    it('rejects when every lookup failed, so a network failure is not read as no card', async () => {
        const failure = new Error('offline')
        fetchFundingAddressLink.mockRejectedValue(failure)
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            {
                wrapper,
            },
        )

        await expect(
            result.current.mutateAsync(['OWNER', 'OTHER']),
        ).rejects.toBe(failure)
        expect(mockRestoreEscrowCard).not.toHaveBeenCalled()
    })

    it('rejects when a lookup failed and the others found no card', async () => {
        const failure = new Error('timeout')
        fetchFundingAddressLink.mockImplementation(
            async ({ address }: { address: string }) => {
                if (address === 'OWNER') throw failure
                return { state: 'unlinked', cardAddress: null }
            },
        )
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            { wrapper },
        )

        await expect(
            result.current.mutateAsync(['OTHER', 'OWNER']),
        ).rejects.toBe(failure)
        expect(mockRestoreEscrowCard).not.toHaveBeenCalled()
    })

    it('skips the backend entirely when there are no addresses to check', async () => {
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            {
                wrapper,
            },
        )

        await expect(result.current.mutateAsync([])).resolves.toBeNull()
        expect(fetchUser).not.toHaveBeenCalled()
    })

    it('rejects without asking when there is no Baanx user', async () => {
        fetchUser.mockResolvedValue(null)
        const { result } = renderHook(
            () => useRestoreEscrowCardMutation(SCOPE),
            {
                wrapper,
            },
        )

        await expect(
            result.current.mutateAsync(['OWNER']),
        ).rejects.toBeInstanceOf(CardUserUnavailableError)
        expect(fetchFundingAddressLink).not.toHaveBeenCalled()
    })
})
