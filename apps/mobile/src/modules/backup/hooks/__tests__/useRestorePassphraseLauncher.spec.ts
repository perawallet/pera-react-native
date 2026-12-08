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

import { describe, test, expect, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'

const mockNavigate = vi.fn()
vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: mockNavigate }),
}))

import { useRestorePassphraseLauncher } from '../useRestorePassphraseLauncher'

describe('useRestorePassphraseLauncher', () => {
    test('opens the restore screen in the backup stack for the account', () => {
        const { result } = renderHook(() => useRestorePassphraseLauncher())

        act(() => {
            result.current('HD_ADDR', 'hd-account')
        })

        expect(mockNavigate).toHaveBeenCalledWith('BackupWallet', {
            screen: 'BackupRestorePassphrase',
            params: { address: 'HD_ADDR', accountId: 'hd-account' },
        })
    })
})
