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
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook } from '@testing-library/react'
import type { RestoreCloudBackupResult } from '@perawallet/wallet-core-backup'
import { useRestoreOutcome } from '../useRestoreOutcome'

const {
    showToastMock,
    restoreErrorCategoryOfMock,
    isRestoreStoppedMock,
    countKeylessAccountsMock,
} = vi.hoisted(() => ({
    isRestoreStoppedMock: vi.fn(() => false),
    countKeylessAccountsMock: vi.fn(() => 0),
    showToastMock: vi.fn(),
    restoreErrorCategoryOfMock: vi.fn(() => 'UNKNOWN'),
}))

const mockHaptics = vi.hoisted(() => ({ success: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    countKeylessAccounts: countKeylessAccountsMock,
}))

vi.mock('@perawallet/wallet-core-backup', () => ({
    restoreErrorCategoryOf: restoreErrorCategoryOfMock,
    isRestoreStopped: isRestoreStoppedMock,
}))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({
        t: (key: string, options?: { count?: number }) =>
            options ? `${key}|${options.count}` : key,
    }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({ showToast: showToastMock }),
}))

const result = (
    incompleteAccountCount: number,
    newerAccountCount: number,
): RestoreCloudBackupResult =>
    ({ incompleteAccountCount, newerAccountCount }) as RestoreCloudBackupResult

describe('useRestoreOutcome', () => {
    beforeEach(() => {
        showToastMock.mockReset()
        mockHaptics.success.mockClear()
    })

    test('plays the success haptic when a restore completes', () => {
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onSuccess(result(0, 0))

        expect(mockHaptics.success).toHaveBeenCalledTimes(1)
    })

    test.each([
        ['accounts missing a chain', 1, 0],
        ['accounts only a newer app can restore', 0, 2],
    ])(
        'plays no success haptic for a partial restore: %s',
        (_label, incomplete, newer) => {
            const { result: hook } = renderHook(() =>
                useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
            )

            hook.current.onSuccess(result(incomplete, newer))

            expect(mockHaptics.success).not.toHaveBeenCalled()
        },
    )

    test.each([
        [
            'INVALID_CREDENTIALS',
            'cloud_backup.restore.error_invalid_credentials',
        ],
        [
            'INVALID_ENCRYPTION_KEY',
            'cloud_backup.restore.error_invalid_encryption_key',
        ],
    ])('toasts its own message for a %s failure', (category, title) => {
        restoreErrorCategoryOfMock.mockReturnValueOnce(category)
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onError(new Error('nope'))

        expect(showToastMock).toHaveBeenCalledWith({
            title,
            body: '',
            type: 'error',
        })
    })

    it('explains that a Cloud Backup is already on', () => {
        restoreErrorCategoryOfMock.mockReturnValueOnce('ALREADY_CONFIGURED')
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onError(new Error('nope'))

        expect(showToastMock).toHaveBeenCalledWith({
            title: 'onboarding.import_account_options.cloud_backup_already_enabled_title',
            body: 'onboarding.import_account_options.cloud_backup_already_enabled_body',
            type: 'error',
        })
    })

    test('says nothing about a restore the app stopped', () => {
        isRestoreStoppedMock.mockReturnValueOnce(true)
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onError(new Error('stopped'))

        expect(showToastMock).not.toHaveBeenCalled()
    })

    test('says which accounts a restore left without a key', () => {
        countKeylessAccountsMock.mockReturnValueOnce(2)
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onSuccess(result(0, 0))

        expect(showToastMock).toHaveBeenCalledWith({
            title: 'cloud_backup.restore.keyless_left|2',
            body: 'cloud_backup.restore.keyless_left_body',
            type: 'warning',
        })
        expect(mockHaptics.success).not.toHaveBeenCalled()

        countKeylessAccountsMock.mockReturnValueOnce(2)
        hook.current.onSuccess(result(1, 3))

        expect(showToastMock).toHaveBeenLastCalledWith(
            expect.objectContaining({
                body: 'cloud_backup.restore.keyless_left_body cloud_backup.restore.partial_success|1 cloud_backup.restore.update_to_restore|3',
            }),
        )
    })

    test('plays no haptic when a restore fails', () => {
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone: vi.fn() }),
        )

        hook.current.onError(new Error('nope'))

        expect(mockHaptics.success).not.toHaveBeenCalled()
    })

    test.each([
        [
            'a full restore',
            0,
            0,
            {
                title: 'cloud_backup.restore.success',
                body: '',
                type: 'success',
            },
        ],
        [
            'accounts missing a chain',
            2,
            0,
            {
                title: 'cloud_backup.restore.partial_success|2',
                body: '',
                type: 'warning',
            },
        ],
        [
            'accounts only a newer app can restore',
            0,
            3,
            {
                title: 'cloud_backup.restore.update_to_restore|3',
                body: '',
                type: 'warning',
            },
        ],
        [
            'both, putting the update in the body',
            1,
            3,
            {
                title: 'cloud_backup.restore.partial_success|1',
                body: 'cloud_backup.restore.update_to_restore|3',
                type: 'warning',
            },
        ],
    ])('toasts %s', (_label, incomplete, newer, toast) => {
        const onDone = vi.fn()
        const { result: hook } = renderHook(() =>
            useRestoreOutcome({ clearDraft: vi.fn(), onDone }),
        )

        hook.current.onSuccess(result(incomplete, newer))

        expect(showToastMock).toHaveBeenCalledWith(toast)
        expect(onDone).toHaveBeenCalled()
    })
})
