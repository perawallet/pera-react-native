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
import { QueryClient, QueryObserver } from '@tanstack/react-query'
import { useCardStore } from '../../store'
import { adoptSignedInUser } from '../finalizeCardRegistration'
import { cardMutationKeys, cardQueryKeys } from '../querykeys'

vi.mock('../../api/auth', () => ({}))
vi.mock('../../api/onboarding', () => ({}))
vi.mock('../../session', () => ({}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const TRANSACTIONS = cardQueryKeys.transactions(SCOPE)
const RECORD = cardQueryKeys.onboardingDetails(SCOPE, 'ob_b')

describe('adoptSignedInUser', () => {
    let queryClient: QueryClient

    beforeEach(() => {
        queryClient = new QueryClient()
        useCardStore.getState().adoptCardUser('user-a')
        queryClient.setQueryData(TRANSACTIONS, ['of user-a'])
        queryClient.setQueryData(RECORD, { id: 'ob_b' })
        queryClient
            .getMutationCache()
            .build(queryClient, { mutationKey: cardMutationKeys.order(SCOPE) })
    })

    const orderAttempts = () => queryClient.getMutationCache().getAll()

    it.each(['user-b', null])(
        "forgets the previous user's data and order when %s signs in",
        userId => {
            adoptSignedInUser(queryClient, userId)

            expect(queryClient.getQueryData(TRANSACTIONS)).toBeUndefined()
            expect(orderAttempts()).toHaveLength(0)
            expect(queryClient.getQueryData(RECORD)).toEqual({ id: 'ob_b' })
        },
    )

    it('keeps everything when the same user signs in again', () => {
        adoptSignedInUser(queryClient, 'user-a')

        expect(queryClient.getQueryData(TRANSACTIONS)).toEqual(['of user-a'])
        expect(orderAttempts()).toHaveLength(1)
    })

    it('clears a mounted screen at once and reads again for the new user', async () => {
        const queryFn = vi.fn().mockResolvedValue(['of user-b'])
        const observer = new QueryObserver(queryClient, {
            queryKey: TRANSACTIONS,
            queryFn,
            staleTime: Infinity,
        })
        const shown: unknown[] = []
        const unsubscribe = observer.subscribe(({ data }) => shown.push(data))

        adoptSignedInUser(queryClient, 'user-b')
        await vi.waitFor(() =>
            expect(observer.getCurrentResult().data).toEqual(['of user-b']),
        )
        unsubscribe()

        expect(queryFn).toHaveBeenCalledTimes(1)
        expect(shown).not.toContainEqual(['of user-a'])
    })
})
