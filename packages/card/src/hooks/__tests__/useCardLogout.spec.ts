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

import { setCardSession } from '../../session'
import { hasCardSession } from '../../session/session-slots'
import { useCardSessionStore, useCardStore } from '../../store'
import { cardMutationKeys, cardQueryKeys } from '../querykeys'
import { useCardLogout } from '../useCardLogout'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

describe('useCardLogout', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        queryClient = new QueryClient()
        vi.clearAllMocks()
        useCardSessionStore.getState().resetState()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )

    it('signs out every network and drops the password', async () => {
        const tokens = { accessToken: 'a', refreshToken: 'r' }
        await setCardSession(tokens, SCOPE)
        await setCardSession(tokens, TESTNET)
        await useCardStore.getState().setPassword('pw')

        const { result } = renderHook(() => useCardLogout(), { wrapper })
        await result.current.logout()

        expect(hasCardSession(SCOPE)).toBe(false)
        expect(hasCardSession(TESTNET)).toBe(false)
        expect(useCardSessionStore.getState().authenticatedScopeKeys).toEqual(
            [],
        )
        expect(useCardStore.getState().hasPassword).toBe(false)
    })

    it('forgets the card data and order attempts, and nothing else', async () => {
        const accountsKey = ['accounts', 'list']
        queryClient.setQueryData(cardQueryKeys.user(SCOPE), { id: 'user-a' })
        queryClient.setQueryData(
            cardQueryKeys.onboardingDetails(SCOPE, 'ob_1'),
            { email: 'a@example.com' },
        )
        queryClient.setQueryData(accountsKey, ['kept'])
        const mutationCache = queryClient.getMutationCache()
        mutationCache.build(queryClient, {
            mutationKey: cardMutationKeys.order(SCOPE),
        })
        mutationCache.build(queryClient, {
            mutationKey: cardMutationKeys.order(TESTNET),
        })
        mutationCache.build(queryClient, { mutationKey: ['accounts', 'save'] })

        const { result } = renderHook(() => useCardLogout(), { wrapper })
        await result.current.logout()

        expect(
            queryClient.getQueryData(cardQueryKeys.user(SCOPE)),
        ).toBeUndefined()
        expect(
            queryClient.getQueryData(
                cardQueryKeys.onboardingDetails(SCOPE, 'ob_1'),
            ),
        ).toBeUndefined()
        expect(queryClient.getQueryData(accountsKey)).toEqual(['kept'])
        expect(
            mutationCache.getAll().map(({ options }) => options.mutationKey),
        ).toEqual([['accounts', 'save']])
    })
})
