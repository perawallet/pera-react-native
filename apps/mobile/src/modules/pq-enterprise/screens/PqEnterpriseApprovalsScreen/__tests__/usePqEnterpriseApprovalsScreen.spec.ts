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
import { act, renderHook } from '@testing-library/react'
import { useAllAccounts } from '@perawallet/wallet-core-accounts'
import { usePqEnterpriseApprovalsScreen } from '../usePqEnterpriseApprovalsScreen'

const mocks = vi.hoisted(() => ({
    decide: vi.fn(),
    submit: vi.fn(),
    requirePinVerification: vi.fn(),
    showError: vi.fn(),
    activity: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-pq-enterprise', () => ({
    usePqeActivityQuery: mocks.activity,
    useDecidePqeApprovalMutation: () => ({
        mutateAsync: mocks.decide,
        isPending: false,
    }),
    useSubmitPqeTransactionMutation: () => ({
        mutateAsync: mocks.submit,
        isPending: false,
    }),
}))
vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: mocks.requirePinVerification,
    }),
}))
vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mocks.showError }),
}))
vi.mock('@react-navigation/native', async importOriginal => ({
    ...(await importOriginal<object>()),
    useRoute: () => ({ params: { accountId: 'acc_1' } }),
}))

const pendingTransfer = {
    approval: { id: 'apr_1' },
    transaction: { id: 'tx_1' },
} as never

describe('usePqEnterpriseApprovalsScreen', () => {
    beforeEach(() => {
        mocks.decide.mockReset().mockResolvedValue(undefined)
        mocks.requirePinVerification.mockReset().mockResolvedValue(true)
        mocks.showError.mockReset()
        mocks.activity.mockReset().mockReturnValue({
            pending: [pendingTransfer],
            transfers: [],
            isLoading: false,
        })
        vi.mocked(useAllAccounts).mockReturnValue([
            {
                id: 'acc_1',
                name: 'Treasury',
                custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
                chains: {},
            },
        ] as never)
    })

    it("lists the account's wallet transfers once, a pending one as an approval only", () => {
        mocks.activity.mockReturnValue({
            pending: [pendingTransfer],
            transfers: [{ id: 'tx_1' }, { id: 'tx_0' }],
            isLoading: false,
        })

        const { result } = renderHook(() => usePqEnterpriseApprovalsScreen())

        expect(mocks.activity).toHaveBeenCalledWith('wal_1')
        expect(result.current.pending).toEqual([pendingTransfer])
        expect(result.current.transfers).toEqual([{ id: 'tx_0' }])
        expect(result.current.isEmpty).toBe(false)
    })

    it('is empty once the wallet has no transfers at all', () => {
        mocks.activity.mockReturnValue({
            pending: [],
            transfers: [],
            isLoading: false,
        })

        const { result } = renderHook(() => usePqEnterpriseApprovalsScreen())

        expect(result.current.isEmpty).toBe(true)
    })

    it('decides behind the PIN, naming the transfer so an approval can submit it', async () => {
        const { result } = renderHook(() => usePqEnterpriseApprovalsScreen())

        await act(() => result.current.handleDecide(pendingTransfer, 'approve'))

        expect(mocks.decide).toHaveBeenCalledWith({
            approvalId: 'apr_1',
            transactionId: 'tx_1',
            value: 'approve',
        })
    })

    it('does not decide when the PIN is cancelled', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = renderHook(() => usePqEnterpriseApprovalsScreen())

        await act(() => result.current.handleDecide(pendingTransfer, 'deny'))

        expect(mocks.decide).not.toHaveBeenCalled()
    })

    it('shows the custodian refusing a decision', async () => {
        const refusal = new Error('approver key is not a member')
        mocks.decide.mockRejectedValue(refusal)
        const { result } = renderHook(() => usePqEnterpriseApprovalsScreen())

        await act(() => result.current.handleDecide(pendingTransfer, 'approve'))

        expect(mocks.showError).toHaveBeenCalledWith(refusal)
    })
})
