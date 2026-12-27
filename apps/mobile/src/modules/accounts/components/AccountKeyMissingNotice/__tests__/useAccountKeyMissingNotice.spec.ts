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

import { renderHook, act } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { useAccountKeyMissingNotice } from '../useAccountKeyMissingNotice'

const mocks = vi.hoisted(() => ({
    isKeyMissing: false,
    remainingAccounts: [] as unknown[],
    removeAccount: vi.fn(),
    navigate: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useIsAccountKeyMissing: () => mocks.isKeyMissing,
    useRemoveAccount: () => mocks.removeAccount,
    getAllAccounts: () => mocks.remainingAccounts,
}))

vi.mock('@routes/navigationRef', () => ({
    navigationRef: { navigate: mocks.navigate },
}))

const account = { id: 'account-1', name: 'One' } as WalletAccount

describe('useAccountKeyMissingNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isKeyMissing = false
        mocks.remainingAccounts = []
        mocks.removeAccount.mockResolvedValue(undefined)
    })

    it('reports whether the reconciliation found the key gone', () => {
        mocks.isKeyMissing = true

        const { result } = renderHook(() => useAccountKeyMissingNotice(account))

        expect(result.current.isKeyMissing).toBe(true)
    })

    it('opens and closes the confirmation', () => {
        const { result } = renderHook(() => useAccountKeyMissingNotice(account))

        act(() => result.current.handleOpenConfirm())
        expect(result.current.isConfirmVisible).toBe(true)

        act(() => result.current.handleCloseConfirm())
        expect(result.current.isConfirmVisible).toBe(false)
    })

    it('removes the account and opens the import options when others remain', async () => {
        mocks.remainingAccounts = [{ id: 'other' }]
        const { result } = renderHook(() => useAccountKeyMissingNotice(account))
        act(() => result.current.handleOpenConfirm())

        await act(() => result.current.handleRemoveAndRestore())

        expect(mocks.removeAccount).toHaveBeenCalledWith('account-1', {
            allowRekeyedDependents: true,
        })
        expect(mocks.navigate).toHaveBeenCalledWith('AddAccount', {
            screen: 'ImportAccountOptions',
        })
        expect(result.current.isConfirmVisible).toBe(false)
    })

    it('leaves the navigation to the root when no account remains', async () => {
        const { result } = renderHook(() => useAccountKeyMissingNotice(account))

        await act(() => result.current.handleRemoveAndRestore())

        expect(mocks.removeAccount).toHaveBeenCalledWith('account-1', {
            allowRekeyedDependents: true,
        })
        expect(mocks.navigate).not.toHaveBeenCalled()
    })
})
