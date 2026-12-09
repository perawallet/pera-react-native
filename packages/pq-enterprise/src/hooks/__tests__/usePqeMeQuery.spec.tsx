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

import React from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import * as pqe from '@perawallet/wallet-extension-pq-enterprise'
import { usePqeMeQuery } from '../usePqeMeQuery'

vi.mock('@perawallet/wallet-extension-pq-enterprise', () => ({
    fetchMe: vi.fn(),
}))
vi.mock('../../api/session', () => ({
    withPqeSession: (call: (context: object) => unknown) => call({}),
}))
vi.mock('../../store/store', () => ({
    usePqeStore: (select: (state: object) => unknown) =>
        select({ connection: { credentialId: 'cred_1' } }),
}))

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
        {children}
    </QueryClientProvider>
)

describe('usePqeMeQuery', () => {
    beforeEach(() => {
        vi.mocked(pqe.fetchMe).mockReset()
    })

    it('reads an admin of the workspace as one', async () => {
        vi.mocked(pqe.fetchMe).mockResolvedValue({
            id: 'usr_1',
            name: 'A',
            roles: [{ role: 'approver' }, { role: 'admin' }],
        })

        const { result } = renderHook(() => usePqeMeQuery(true), { wrapper })

        await waitFor(() => expect(result.current.isAdmin).toBe(true))
    })

    it('reads a member without the admin role as no admin', async () => {
        vi.mocked(pqe.fetchMe).mockResolvedValue({
            id: 'usr_2',
            name: 'B',
            roles: [{ role: 'approver' }],
        })

        const { result } = renderHook(() => usePqeMeQuery(true), { wrapper })

        await waitFor(() => expect(pqe.fetchMe).toHaveBeenCalled())
        expect(result.current.isAdmin).toBe(false)
    })

    it('asks the workspace nothing for another account', () => {
        renderHook(() => usePqeMeQuery(false), { wrapper })

        expect(pqe.fetchMe).not.toHaveBeenCalled()
    })
})
