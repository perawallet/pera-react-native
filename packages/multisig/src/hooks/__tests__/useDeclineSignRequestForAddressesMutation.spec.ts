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
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { useDeclineSignRequestForAddressesMutation } from '../useDeclineSignRequestForAddressesMutation'
import { getSignRequestDetailQueryKey } from '../querykeys'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const mocks = vi.hoisted(() => ({ addSignature: vi.fn() }))

vi.mock('../../api/endpoints', () => ({
    addSignature: mocks.addSignature,
}))

const setup = (onSuccess?: () => void) => {
    const queryClient = new QueryClient({
        defaultOptions: { mutations: { retry: false } },
    })
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
    const { result } = renderHook(
        () => useDeclineSignRequestForAddressesMutation({ onSuccess }),
        { wrapper },
    )
    return { result, invalidate }
}

const VARIABLES = {
    scope: SCOPE,
    deviceId: 'device-1',
    signRequestId: 'sr-1',
    addresses: ['A', 'B'],
}

describe('useDeclineSignRequestForAddressesMutation', () => {
    beforeEach(() => {
        mocks.addSignature.mockReset()
    })

    test('declines for every address in one post, then refreshes', async () => {
        mocks.addSignature.mockResolvedValue({ id: 'sr-1' })
        const onSuccess = vi.fn()
        const { result, invalidate } = setup(onSuccess)

        await act(() => result.current.declineAsync(VARIABLES))

        expect(mocks.addSignature).toHaveBeenCalledWith(SCOPE, 'sr-1', [
            { address: 'A', response: 'declined', device_id: 'device-1' },
            { address: 'B', response: 'declined', device_id: 'device-1' },
        ])
        expect(invalidate).toHaveBeenCalledWith({
            queryKey: getSignRequestDetailQueryKey(SCOPE, 'sr-1'),
        })
        expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    test('rejects and refreshes nothing when the post fails', async () => {
        mocks.addSignature.mockRejectedValue(new Error('offline'))
        const onSuccess = vi.fn()
        const { result, invalidate } = setup(onSuccess)

        await expect(
            act(() => result.current.declineAsync(VARIABLES)),
        ).rejects.toThrow('offline')

        expect(invalidate).not.toHaveBeenCalled()
        expect(onSuccess).not.toHaveBeenCalled()
    })
})
