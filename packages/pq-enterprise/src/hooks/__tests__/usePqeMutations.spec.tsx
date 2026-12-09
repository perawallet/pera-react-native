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
import { act, renderHook } from '@testing-library/react'
import * as pqe from '@perawallet/wallet-extension-pq-enterprise'
import { useDecidePqeApprovalMutation } from '../usePqeMutations'

vi.mock('@perawallet/wallet-extension-pq-enterprise', () => ({
    decideApproval: vi.fn(),
    fetchTransaction: vi.fn(),
    submitTransaction: vi.fn(),
}))
vi.mock('../../api/session', () => ({
    withPqeSession: (call: (context: object) => unknown) => call({}),
}))
vi.mock('../../passkey/sealedKey', () => ({}))
vi.mock('../../accounts', () => ({}))
vi.mock('../../store/store', () => ({}))
vi.mock('@perawallet/wallet-core-chain-shared', () => ({}))

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
        {children}
    </QueryClientProvider>
)

const decide = async (value: pqe.PqeDecision) => {
    const { result } = renderHook(() => useDecidePqeApprovalMutation(), {
        wrapper,
    })
    await act(() =>
        result.current.mutateAsync({
            approvalId: 'apr_1',
            transactionId: 'tx_1',
            value,
        }),
    )
}

describe('useDecidePqeApprovalMutation', () => {
    beforeEach(() => {
        vi.mocked(pqe.submitTransaction).mockReset()
    })

    it('submits the transfer when the approval completed the quorum', async () => {
        vi.mocked(pqe.fetchTransaction).mockResolvedValue({
            status: 'queued',
        } as pqe.PqeTransaction)

        await decide('approve')

        expect(pqe.submitTransaction).toHaveBeenCalledWith({}, 'tx_1')
    })

    it('leaves the transfer waiting while other approvals are still owed', async () => {
        vi.mocked(pqe.fetchTransaction).mockResolvedValue({
            status: 'pending_approval',
        } as pqe.PqeTransaction)

        await decide('approve')

        expect(pqe.submitTransaction).not.toHaveBeenCalled()
    })

    it('never submits after a denial', async () => {
        await decide('deny')

        expect(pqe.submitTransaction).not.toHaveBeenCalled()
    })
})
