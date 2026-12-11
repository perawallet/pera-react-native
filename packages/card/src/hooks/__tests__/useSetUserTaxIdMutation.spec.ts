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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import React from 'react'

const { setUserTaxId, fetchUser } = vi.hoisted(() => ({
    setUserTaxId: vi.fn(),
    fetchUser: vi.fn(),
}))
vi.mock('../../api/user', async () => ({
    ...(await vi.importActual('../../api/user')),
    setUserTaxId,
    fetchUser,
}))

import { useSetUserTaxIdMutation } from '../useSetUserTaxIdMutation'
import { CardTaxIdInvalidError } from '../../api/user'
import { cardQueryKeys } from '../querykeys'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const INPUT = { tin: 'DE123', tinCountry: 'DE' }

/** A ky-shaped rejection whose body getCardApiError can read. */
const baanxError = (status: number, message: string) => ({
    data: { message },
    response: { status },
})

describe('useSetUserTaxIdMutation', () => {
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

    it('stores the tax ID and refreshes the user record', async () => {
        setUserTaxId.mockResolvedValue(undefined)
        const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

        const { result } = renderHook(() => useSetUserTaxIdMutation(SCOPE), {
            wrapper,
        })
        result.current.mutate(INPUT)

        await waitFor(() => expect(result.current.isSuccess).toBe(true))
        expect(setUserTaxId).toHaveBeenCalledWith({
            scope: SCOPE,
            input: INPUT,
        })
        expect(invalidateSpy).toHaveBeenCalledWith({
            queryKey: cardQueryKeys.user(SCOPE),
        })
    })

    it('rejects a format Baanx refuses (422) as CardTaxIdInvalidError', async () => {
        setUserTaxId.mockRejectedValue(baanxError(422, 'Data validation error'))

        const { result } = renderHook(() => useSetUserTaxIdMutation(SCOPE), {
            wrapper,
        })
        result.current.mutate(INPUT)

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error).toBeInstanceOf(CardTaxIdInvalidError)
        expect(fetchUser).not.toHaveBeenCalled()
    })

    it('settles a 400 as success when the user record already has a tax ID', async () => {
        setUserTaxId.mockRejectedValue(
            baanxError(400, 'Tax ID is already set for this account'),
        )
        fetchUser.mockResolvedValue({ id: 'u1', hasTin: true })

        const { result } = renderHook(() => useSetUserTaxIdMutation(SCOPE), {
            wrapper,
        })
        result.current.mutate(INPUT)

        await waitFor(() => expect(result.current.isSuccess).toBe(true))
        expect(fetchUser).toHaveBeenCalledWith({ scope: SCOPE })
    })

    it('rethrows a 400 when the user record still has no tax ID', async () => {
        const error = baanxError(400, 'Something went wrong')
        setUserTaxId.mockRejectedValue(error)
        fetchUser.mockResolvedValue({ id: 'u1', hasTin: false })
        const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')

        const { result } = renderHook(() => useSetUserTaxIdMutation(SCOPE), {
            wrapper,
        })
        result.current.mutate(INPUT)

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.error).toBe(error)
        expect(invalidateSpy).toHaveBeenCalledWith({
            queryKey: cardQueryKeys.user(SCOPE),
        })
    })
})
