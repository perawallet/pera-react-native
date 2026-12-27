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

import { describe, expect, test, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import { useCloudBackupPasskeys } from '../useCloudBackupPasskeys'

const { navigateMock, reviewMock, devicePasskeysMock } = vi.hoisted(() => ({
    navigateMock: vi.fn(),
    reviewMock: { current: {} as Record<string, unknown> },
    devicePasskeysMock: { current: [] as object[] },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => ({ navigate: navigateMock }),
}))

vi.mock('../../../hooks/useBackupPasskeyReview', () => ({
    useBackupPasskeyReview: () => reviewMock.current,
}))

vi.mock('@perawallet/wallet-core-passkeys', () => ({
    usePasskeysQuery: () => ({ passkeys: devicePasskeysMock.current }),
}))

const PASSKEY = { credentialId: 'cred-1', origin: 'one.example' }

beforeEach(() => {
    vi.clearAllMocks()
    devicePasskeysMock.current = [PASSKEY]
    reviewMock.current = {
        passkeys: [PASSKEY],
        notBackedUpPasskeys: [PASSKEY],
        availableFromBackup: [{ credentialId: 'gone', label: 'Old laptop' }],
        isLoading: false,
        isBackedUp: () => false,
        isBusy: () => false,
        backUpPasskey: vi.fn(),
    }
})

describe('useCloudBackupPasskeys', () => {
    test('surfaces both review counts', () => {
        const { result } = renderHook(() => useCloudBackupPasskeys())

        expect(result.current.notBackedUpCount).toBe(1)
        expect(result.current.availableFromBackupCount).toBe(1)
        expect(result.current.hasUnsupportedPasskeys).toBe(false)
    })

    test('reports passkeys the device holds but cannot back up', () => {
        reviewMock.current = { ...reviewMock.current, passkeys: [] }

        const { result } = renderHook(() => useCloudBackupPasskeys())

        expect(result.current.items).toEqual([])
        expect(result.current.hasUnsupportedPasskeys).toBe(true)
    })

    test('reports the wait while the passkeys are being proven', () => {
        reviewMock.current = { ...reviewMock.current, isLoading: true }

        const { result } = renderHook(() => useCloudBackupPasskeys())

        expect(result.current.isLoading).toBe(true)
    })

    test('navigates to the review screen', () => {
        const { result } = renderHook(() => useCloudBackupPasskeys())

        result.current.onReview()

        expect(navigateMock).toHaveBeenCalledWith('CloudBackupPasskeysReview')
    })
})
