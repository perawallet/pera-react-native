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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn() },
    requiresBackup: true,
    account: { id: 'account-1' } as unknown,
    useRequiresMnemonicBackup: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    useRequiresMnemonicBackup: mocks.useRequiresMnemonicBackup,
}))

import { useBackupReminderBanner } from '../useBackupReminderBanner'

describe('useBackupReminderBanner', () => {
    beforeEach(() => {
        mocks.useRequiresMnemonicBackup.mockImplementation(
            () => mocks.requiresBackup,
        )
        mocks.requiresBackup = true
    })

    it('is hidden when the selected account needs no backup', () => {
        mocks.requiresBackup = false

        const { result } = renderHook(() => useBackupReminderBanner())

        expect(result.current.isVisible).toBe(false)
    })

    it('shows for the selected account while its phrase is not backed up', () => {
        const { result } = renderHook(() => useBackupReminderBanner())

        expect(mocks.useRequiresMnemonicBackup).toHaveBeenCalledWith(
            mocks.account,
        )
        expect(result.current.isVisible).toBe(true)
    })

    it('starts the backup flow, which ends in verification', () => {
        const { result } = renderHook(() => useBackupReminderBanner())

        act(() => result.current.backUp())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Backup', {
            screen: 'ShowPhrase',
        })
    })
})
