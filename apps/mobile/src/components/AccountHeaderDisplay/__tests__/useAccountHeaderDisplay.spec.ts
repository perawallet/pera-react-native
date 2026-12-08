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

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { useAccountHeaderDisplay } from '../useAccountHeaderDisplay'

const mockHoldingSources = vi.fn()
const mockHasDuplicateName = vi.fn()

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountHoldingSources: (account: unknown) => mockHoldingSources(account),
}))

vi.mock('@hooks/useUniqueAccountName', () => ({
    useUniqueAccountName: () => ({ hasDuplicateName: mockHasDuplicateName }),
}))

const ACCOUNT = { id: 'account-1', name: 'Main' } as WalletAccount

describe('useAccountHeaderDisplay', () => {
    beforeEach(() => {
        mockHoldingSources.mockReturnValue([{ chainId: 'algorand' }])
        mockHasDuplicateName.mockReturnValue(false)
    })

    it('shows the secondary label for a single-chain account', () => {
        const { result } = renderHook(() => useAccountHeaderDisplay(ACCOUNT))

        expect(result.current.shouldShowSecondaryLabel).toBe(true)
    })

    it('drops the secondary label for a multi-chain account with a unique name', () => {
        mockHoldingSources.mockReturnValue([
            { chainId: 'algorand' },
            { chainId: 'ethereum' },
        ])

        const { result } = renderHook(() => useAccountHeaderDisplay(ACCOUNT))

        expect(result.current.shouldShowSecondaryLabel).toBe(false)
    })

    it('keeps the secondary label for a multi-chain account whose name is shared', () => {
        mockHoldingSources.mockReturnValue([
            { chainId: 'algorand' },
            { chainId: 'ethereum' },
        ])
        mockHasDuplicateName.mockReturnValue(true)

        const { result } = renderHook(() => useAccountHeaderDisplay(ACCOUNT))

        expect(result.current.shouldShowSecondaryLabel).toBe(true)
    })

    it('shows the secondary label when there is no account', () => {
        mockHoldingSources.mockReturnValue([])

        const { result } = renderHook(() => useAccountHeaderDisplay(null))

        expect(result.current.shouldShowSecondaryLabel).toBe(true)
        expect(mockHasDuplicateName).not.toHaveBeenCalled()
    })
})
