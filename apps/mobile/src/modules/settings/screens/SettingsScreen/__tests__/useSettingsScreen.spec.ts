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

import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
    type Mock,
} from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useSettingsScreen } from '../useSettingsScreen'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useWebView } from '@modules/webview'
import { clearAccountsStore, useDeleteAllData } from '@hooks/useDeleteAllData'
import { routeCapabilities } from '@routes/capabilities'
import { useMigrationGateStore } from '@perawallet/wallet-core-migrate'

const { mockRequestBottomSheet } = vi.hoisted(() => ({
    mockRequestBottomSheet: vi.fn(),
}))

vi.mock('@hooks/useAppNavigation', () => ({
    useAppNavigation: vi.fn(),
}))

vi.mock('@hooks/useLanguage')

vi.mock('@modules/webview', () => ({
    useWebView: vi.fn(),
}))

vi.mock('@hooks/useDeleteAllData', () => ({
    useDeleteAllData: vi.fn(),
    clearAccountsStore: vi.fn(),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

vi.mock('@routes/capabilities', async importOriginal => {
    const actual = await importOriginal<typeof import('@routes/capabilities')>()
    return {
        ...actual,
        routeCapabilities: { ...actual.routeCapabilities },
    }
})

vi.mock('@components/ConfirmActionContent', () => ({
    ConfirmActionContent: () => null,
}))

vi.mock('@modules/settings/components/DeleteAllSuccessContent', () => ({
    DeleteAllSuccessContent: () => null,
}))

vi.mock('@modules/settings/components/RatingsContent', () => ({
    RatingsContent: () => null,
}))

const mockHasUnimported = vi.hoisted(() => vi.fn())
vi.mock('@perawallet/wallet-core-migrate', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-migrate')
    >()),
    hasUnimportedLegacyAccounts: mockHasUnimported,
}))

vi.mock('../useSettingsOptions', () => ({
    useSettingsOptions: vi.fn(() => ({
        settingsOptions: [],
    })),
}))

vi.mock('@perawallet/wallet-core-shared', async () => {
    const actual = await vi.importActual<object>(
        '@perawallet/wallet-core-shared',
    )
    return {
        ...actual,
        generateUniqueId: vi.fn(() => 'mock-uuid'),
    }
})

describe('useSettingsScreen', () => {
    const mockPush = vi.fn()
    const mockPushWebView = vi.fn()
    const mockNavigate = vi.fn()
    const mockDeleteAllData = vi.fn().mockResolvedValue(undefined)

    beforeEach(() => {
        vi.clearAllMocks()
        mockHasUnimported.mockResolvedValue(false)
        routeCapabilities.deleteAllDataSuccessSheet = true
        mockRequestBottomSheet.mockResolvedValue(undefined)
        ;(useAppNavigation as Mock).mockReturnValue({
            push: mockPush,
            navigate: mockNavigate,
        })
        ;(useWebView as Mock).mockReturnValue({
            pushWebView: mockPushWebView,
        })
        ;(useDeleteAllData as Mock).mockReturnValue({
            deleteAllData: mockDeleteAllData,
        })
    })

    it('returns settings handlers', () => {
        const { result } = renderHook(() => useSettingsScreen())

        expect(result.current.openDeleteConfirm).toBeDefined()
        expect(result.current.settingsOptions).toBeDefined()
        expect(result.current.handleTapEvent).toBeDefined()
    })

    it('asks the migration gate for the import and does not navigate when the legacy import is tapped', () => {
        useMigrationGateStore.setState({ skipped: true, isChecking: false })
        const { result } = renderHook(() => useSettingsScreen())

        act(() => {
            result.current.handleTapEvent({
                title: 'Import',
                icon: 'wallet-import',
                action: 'importLegacyWallets',
            })
        })

        expect(useMigrationGateStore.getState()).toMatchObject({
            skipped: false,
            isChecking: true,
        })
        expect(mockPush).not.toHaveBeenCalled()
        expect(mockNavigate).not.toHaveBeenCalled()
    })

    it('navigates to settings page when route is provided', () => {
        const { result } = renderHook(() => useSettingsScreen())

        act(() => {
            result.current.handleTapEvent({
                title: 'Security',
                icon: 'shield-check',
                route: 'SecuritySettings',
            })
        })

        expect(mockPush).toHaveBeenCalledWith('SecuritySettings')
        expect(mockPushWebView).not.toHaveBeenCalled()
    })

    it('opens cloud backup', () => {
        const { result } = renderHook(() => useSettingsScreen())

        act(() => {
            result.current.handleTapEvent({
                title: 'Cloud Backup',
                icon: 'cloud-check',
                route: 'CloudBackupSettings',
            })
        })

        expect(mockPush).toHaveBeenCalledWith('CloudBackupSettings')
    })

    it('opens webview when url is provided', () => {
        const { result } = renderHook(() => useSettingsScreen())

        act(() => {
            result.current.handleTapEvent({
                title: 'Support',
                icon: 'question-mark',
                url: 'https://support.example.com',
            })
        })

        expect(mockPushWebView).toHaveBeenCalledWith({
            url: 'https://support.example.com',
            id: 'mock-uuid',
        })
        expect(mockPush).not.toHaveBeenCalled()
    })

    it('requests the rating bottom sheet when neither route nor url is provided', async () => {
        const { result } = renderHook(() => useSettingsScreen())

        // openRatingModal dynamically imports RatingsContent (kept out of the
        // web bundle) before requesting the sheet, so this crosses a microtask.
        await act(async () => {
            result.current.handleTapEvent({
                title: 'Rate App',
                icon: 'star',
            })
        })

        expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
        const arg = mockRequestBottomSheet.mock.calls[0][0]
        expect(arg.options).toEqual({
            size: 'auto',
            enablePanDownToClose: true,
        })
        expect(mockPush).not.toHaveBeenCalled()
        expect(mockPushWebView).not.toHaveBeenCalled()
    })

    describe('openDeleteConfirm', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        it('opens the confirm sheet but does not delete when user cancels', async () => {
            mockRequestBottomSheet.mockResolvedValueOnce(undefined)
            const { result } = renderHook(() => useSettingsScreen())

            await act(async () => {
                await result.current.openDeleteConfirm()
            })

            expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
            expect(mockDeleteAllData).not.toHaveBeenCalled()
        })

        it.each([
            [false, 'settings.main.remove_message'],
            [
                true,
                'settings.main.remove_unimported_warning\n\nsettings.main.remove_message',
            ],
        ])(
            'names the accounts left to import only when there are some (%s)',
            async (mayHaveUnimportedAccounts, message) => {
                mockHasUnimported.mockResolvedValue(mayHaveUnimportedAccounts)
                const { result } = renderHook(() => useSettingsScreen())

                await act(async () => {
                    await result.current.openDeleteConfirm()
                })

                const { contents } = mockRequestBottomSheet.mock.calls[0][0]
                expect(contents.props.message).toBe(message)
            },
        )

        it('names them when the check fails', async () => {
            mockHasUnimported.mockRejectedValue(new Error('unreadable'))
            const { result } = renderHook(() => useSettingsScreen())

            await act(async () => {
                await result.current.openDeleteConfirm()
            })

            expect(
                mockRequestBottomSheet.mock.calls[0][0].contents.props.message,
            ).toContain('settings.main.remove_unimported_warning')
        })

        it('opens the sheet only once the check has answered', async () => {
            let answer = (_mayHave: boolean) => {}
            mockHasUnimported.mockReturnValue(
                new Promise<boolean>(resolve => {
                    answer = resolve
                }),
            )
            const { result } = renderHook(() => useSettingsScreen())

            let opened: Promise<void> | undefined
            await act(async () => {
                opened = result.current.openDeleteConfirm()
            })
            expect(mockRequestBottomSheet).not.toHaveBeenCalled()

            await act(async () => {
                answer(true)
                await opened
            })
            expect(
                mockRequestBottomSheet.mock.calls[0][0].contents.props.message,
            ).toContain('settings.main.remove_unimported_warning')
        })

        it('clears data and shows the success sheet when user confirms', async () => {
            // First call resolves true (confirm), second call is the success sheet.
            mockRequestBottomSheet
                .mockResolvedValueOnce(true)
                .mockResolvedValueOnce(undefined)
            const { result } = renderHook(() => useSettingsScreen())

            await act(async () => {
                await result.current.openDeleteConfirm()
                await vi.runOnlyPendingTimersAsync()
            })

            expect(mockDeleteAllData).toHaveBeenCalledTimes(1)
            expect(mockRequestBottomSheet).toHaveBeenCalledTimes(2)
            expect(mockNavigate).toHaveBeenCalledExactlyOnceWith('Onboarding', {
                screen: 'OnboardingHome',
            })
            const successArg = mockRequestBottomSheet.mock.calls[1][0]
            expect(successArg.options).toEqual({
                size: 'auto',
                enablePanDownToClose: true,
            })
        })

        it('drops to onboarding without the success sheet when the wipe reports a failure', async () => {
            mockRequestBottomSheet.mockResolvedValueOnce(true)
            mockDeleteAllData.mockRejectedValueOnce(new Error('keystore busy'))
            const { result } = renderHook(() => useSettingsScreen())

            await act(async () => {
                await result.current.openDeleteConfirm()
            })

            expect(clearAccountsStore).toHaveBeenCalledTimes(1)
            expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
        })

        it('clears the account store without a success sheet or navigation when the capability is off', async () => {
            routeCapabilities.deleteAllDataSuccessSheet = false
            mockRequestBottomSheet.mockResolvedValueOnce(true)
            const { result } = renderHook(() => useSettingsScreen())

            await act(async () => {
                await result.current.openDeleteConfirm()
                await vi.runOnlyPendingTimersAsync()
            })

            expect(mockDeleteAllData).toHaveBeenCalledTimes(1)
            expect(mockRequestBottomSheet).toHaveBeenCalledTimes(1)
            expect(clearAccountsStore).toHaveBeenCalledTimes(1)
            expect(mockNavigate).not.toHaveBeenCalled()
        })
    })
})
