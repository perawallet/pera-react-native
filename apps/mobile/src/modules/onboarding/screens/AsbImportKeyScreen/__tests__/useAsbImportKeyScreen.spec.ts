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
import { renderHook, act } from '@testing-library/react'
import type { SecureBackupPayload } from '@perawallet/wallet-core-backup'
import { useAsbImportFlowStore } from '@modules/onboarding/hooks'

import { useAsbImportKeyScreen } from '../useAsbImportKeyScreen'

const mockFunnel = vi.hoisted(() => ({ failed: vi.fn() }))
vi.mock('@utils/accountFunnel', () => ({ accountFunnel: mockFunnel }))

const mocks = vi.hoisted(() => ({
    replace: vi.fn(),
    errorToast: vi.fn(),
    decrypt: vi.fn(),
}))

vi.mock('@hooks/useAppNavigation', () => {
    const navigation = { replace: mocks.replace }
    return { useAppNavigation: () => navigation }
})

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ errorToast: mocks.errorToast }),
}))

vi.mock('@hooks/useLanguage')

vi.mock('@modules/onboarding/hooks', async () => ({
    useAsbImportFlowStore: (
        await vi.importActual<
            typeof import('@modules/onboarding/hooks/asbImportFlowStore')
        >('@modules/onboarding/hooks/asbImportFlowStore')
    ).useAsbImportFlowStore,
    useMnemonicWordEntry: () => ({
        areAllWordsValid: true,
        getMnemonicIndices: () => new Uint16Array(12),
    }),
}))

vi.mock('@perawallet/wallet-core-backup', async importOriginal => ({
    ...(await importOriginal<object>()),
    secureBackupRecoveryWordCount: () => 12,
    decryptBackupPayload: mocks.decrypt,
}))

const payload = (
    addresses: string[],
    unreadableAccountCount: number,
): SecureBackupPayload => ({
    accounts: addresses.map(address => ({
        address,
        name: null,
        kind: 'watch',
        privateKey: null,
    })),
    unreadableAccountCount,
    providerName: null,
    deviceId: null,
})

const submit = async () => {
    const { result } = renderHook(() => useAsbImportKeyScreen())
    await act(() => result.current.handleContinue())
}

describe('useAsbImportKeyScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useAsbImportFlowStore.getState().reset()
        useAsbImportFlowStore
            .getState()
            .setEnvelope({ version: '1.0', suite: 's', ciphertext: 'c' })
    })

    it('moves on to the account selection with the decrypted payload', async () => {
        const decrypted = payload(['A'], 1)
        mocks.decrypt.mockReturnValue(decrypted)

        await submit()

        expect(useAsbImportFlowStore.getState().payload).toBe(decrypted)
        expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
            'AsbImportSelectAccounts',
        )
        expect(mockFunnel.failed).not.toHaveBeenCalled()
    })

    it('goes straight to the result when no row could be read', async () => {
        mocks.decrypt.mockReturnValue(payload([], 2))

        await submit()

        expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
            'AsbImportResult',
            { importedCount: 0, skippedDuplicateCount: 0, failedCount: 2 },
        )
        expect(useAsbImportFlowStore.getState().payload).toBeNull()
        expect(mockFunnel.failed).toHaveBeenCalledExactlyOnceWith(
            'import_backup',
            undefined,
            'invalid',
        )
    })
})
