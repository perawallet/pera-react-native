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

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { useSettingsSecurityScreen } from '../useSettingsSecurityScreen'
import { usePinCode, useBiometrics } from '@perawallet/wallet-core-security'
import { usePreferences } from '@perawallet/wallet-core-settings'

vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: vi.fn(),
    useBiometrics: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    usePreferences: vi.fn(),
}))

const { mockRemoteFlags, mockRouteCapabilities } = vi.hoisted(() => ({
    mockRemoteFlags: {} as Record<string, boolean>,
    mockRouteCapabilities: { pin: true },
}))

vi.mock('@routes/capabilities', () => ({
    routeCapabilities: mockRouteCapabilities,
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    useRemoteConfig: () => ({
        getBooleanValue: (key: string, fallback: boolean) =>
            mockRemoteFlags[key] ?? fallback,
    }),
    RemoteConfigKeys: {
        enable_motion_lock: 'enable-motion-lock',
        enable_duress_pin: 'enable-duress-pin',
    },
}))

const { mockRequestBottomSheet } = vi.hoisted(() => ({
    mockRequestBottomSheet: vi.fn(),
}))

vi.mock('@modules/bottom-sheet', () => ({
    useBottomSheet: () => ({
        request: mockRequestBottomSheet,
        requestByType: vi.fn(),
        dismiss: vi.fn(),
        dismissAll: vi.fn(),
    }),
}))

vi.mock('@modules/security', () => ({
    PinEditContent: () => null,
}))

vi.mock('@hooks/useLanguage')

const { mockErrorToast } = vi.hoisted(() => ({
    mockErrorToast: vi.fn(),
}))

const mockShowError = vi.hoisted(() => vi.fn())

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@hooks/useToast', () => ({
    useToast: () => ({
        errorToast: mockErrorToast,
    }),
}))

describe('useSettingsSecurityScreen', () => {
    const mockCheckPinEnabled = vi.fn()
    const mockSavePin = vi.fn()
    const mockEnableBiometrics = vi.fn()
    const mockDisableBiometrics = vi.fn()
    const mockSetPreference = vi.fn()
    const mockGetPreference = vi.fn()
    const mockVerifyPin = vi.fn()
    const mockSaveDuressPin = vi.fn()
    const mockCheckDuressPinEnabled = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        mockRouteCapabilities.pin = true
        for (const key of Object.keys(mockRemoteFlags)) {
            delete mockRemoteFlags[key]
        }
        mockCheckPinEnabled.mockResolvedValue(false)
        mockCheckDuressPinEnabled.mockResolvedValue(false)
        mockGetPreference.mockReturnValue(undefined)
        mockVerifyPin.mockResolvedValue({ kind: 'fail' })
        ;(usePinCode as Mock).mockReturnValue({
            checkPinEnabled: mockCheckPinEnabled,
            savePin: mockSavePin,
            verifyPin: mockVerifyPin,
            saveDuressPin: mockSaveDuressPin,
            checkDuressPinEnabled: mockCheckDuressPinEnabled,
        })
        ;(useBiometrics as Mock).mockReturnValue({
            isEnabled: false,
            isAvailable: false,
            enableBiometrics: mockEnableBiometrics,
            disableBiometrics: mockDisableBiometrics,
        })
        ;(usePreferences as Mock).mockReturnValue({
            setPreference: mockSetPreference,
            getPreference: mockGetPreference,
        })
        mockRequestBottomSheet.mockResolvedValue(undefined)
    })

    it('should return initial state', async () => {
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await waitFor(() => {
            expect(result.current.isPinEnabled).toBe(false)
        })

        expect(result.current.isBiometricEnabled).toBe(false)
        expect(result.current.isBiometricsAvailable).toBe(false)
    })

    it('should check pin settings on mount', async () => {
        renderHook(() => useSettingsSecurityScreen())

        await waitFor(() => {
            expect(mockCheckPinEnabled).toHaveBeenCalled()
        })
    })

    it('should update isPinEnabled when checkPinEnabled returns true', async () => {
        mockCheckPinEnabled.mockResolvedValue(true)

        const { result } = renderHook(() => useSettingsSecurityScreen())

        await waitFor(() => {
            expect(result.current.isPinEnabled).toBe(true)
        })
    })

    it('should reflect isBiometricEnabled from useBiometrics hook', () => {
        ;(useBiometrics as Mock).mockReturnValue({
            isEnabled: true,
            isAvailable: false,
            enableBiometrics: mockEnableBiometrics,
            disableBiometrics: mockDisableBiometrics,
        })

        const { result } = renderHook(() => useSettingsSecurityScreen())

        expect(result.current.isBiometricEnabled).toBe(true)
    })

    it('should reflect isBiometricsAvailable from useBiometrics hook', () => {
        ;(useBiometrics as Mock).mockReturnValue({
            isEnabled: false,
            isAvailable: true,
            enableBiometrics: mockEnableBiometrics,
            disableBiometrics: mockDisableBiometrics,
        })

        const { result } = renderHook(() => useSettingsSecurityScreen())

        expect(result.current.isBiometricsAvailable).toBe(true)
    })

    describe('handlePinToggle', () => {
        it('opens the PIN sheet when enabling PIN and persists on success', async () => {
            mockRequestBottomSheet.mockResolvedValue(true)
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            await act(async () => {
                await result.current.handlePinToggle(true)
            })

            expect(mockRequestBottomSheet).toHaveBeenCalled()
            expect(mockSavePin).not.toHaveBeenCalled()
            expect(mockSetPreference).toHaveBeenCalled()
        })

        it('opens no setup when a PIN is already set', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await act(() => result.current.handlePinToggle(true))

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
            expect(result.current.isPinEnabled).toBe(true)
        })

        it('clears the saved PIN when disabling PIN and the sheet resolves with success', async () => {
            mockRequestBottomSheet.mockResolvedValue(true)
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            await act(async () => {
                await result.current.handlePinToggle(false)
            })

            expect(mockSavePin).toHaveBeenCalledWith(null)
        })

        it('does nothing when the sheet is dismissed', async () => {
            mockRequestBottomSheet.mockResolvedValue(undefined)
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            await act(async () => {
                await result.current.handlePinToggle(true)
            })

            expect(mockSavePin).not.toHaveBeenCalled()
            expect(mockSetPreference).not.toHaveBeenCalled()
        })
    })

    describe('handleBiometricToggle', () => {
        beforeEach(() => {
            mockRequestBottomSheet.mockResolvedValue(true)
        })

        it('verifies the PIN before enabling biometrics', async () => {
            const order: string[] = []
            mockRequestBottomSheet.mockImplementation(async () => {
                order.push('pin-sheet')
                return true
            })
            mockEnableBiometrics.mockImplementation(async () => {
                order.push('enable')
                return { ok: true }
            })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await act(async () => {
                await result.current.handleBiometricToggle(true)
            })

            expect(order).toEqual(['pin-sheet', 'enable'])
            const [{ contents }] = mockRequestBottomSheet.mock.calls[0]
            expect(contents.props.mode).toBe('verify')
        })

        it('leaves biometrics off when the PIN sheet is cancelled', async () => {
            mockRequestBottomSheet.mockResolvedValue(undefined)

            const { result } = renderHook(() => useSettingsSecurityScreen())

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(true)
            })

            expect(success!).toBe(false)
            expect(mockEnableBiometrics).not.toHaveBeenCalled()
        })

        it('does not ask for the PIN to turn biometrics off', async () => {
            mockDisableBiometrics.mockResolvedValue(undefined)

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await act(async () => {
                await result.current.handleBiometricToggle(false)
            })

            expect(mockRequestBottomSheet).not.toHaveBeenCalled()
        })

        it('should call enableBiometrics when enabling biometrics', async () => {
            mockEnableBiometrics.mockResolvedValue({ ok: true })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(true)
            })

            expect(mockEnableBiometrics).toHaveBeenCalled()
            expect(success!).toBe(true)
        })

        // Regression: AndroidX BiometricPrompt's PromptInfo.Builder#build()
        // throws unless a non-empty negative button text is supplied when
        // DEVICE_CREDENTIAL isn't in the allowed authenticators. The screen
        // must forward a localized cancelLabel through to enableBiometrics.
        it('forwards a localized title and cancelLabel to enableBiometrics', async () => {
            mockEnableBiometrics.mockResolvedValue({ ok: true })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            await act(async () => {
                await result.current.handleBiometricToggle(true)
            })

            expect(mockEnableBiometrics).toHaveBeenCalledWith(
                expect.objectContaining({
                    title: expect.any(String),
                    cancelLabel: expect.any(String),
                }),
            )
            const arg = mockEnableBiometrics.mock.calls[0][0]
            expect(arg.title.length).toBeGreaterThan(0)
            expect(arg.cancelLabel.length).toBeGreaterThan(0)
        })

        it('should call disableBiometrics when disabling biometrics', async () => {
            mockDisableBiometrics.mockResolvedValue(undefined)

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(false)
            })

            expect(mockDisableBiometrics).toHaveBeenCalled()
            expect(success!).toBe(true)
        })

        it('should return false when enableBiometrics fails', async () => {
            mockEnableBiometrics.mockResolvedValue({
                ok: false,
                reason: 'declined',
            })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(true)
            })

            expect(success!).toBe(false)
            // A generic failure shows the generic error toast.
            expect(mockErrorToast).toHaveBeenCalledWith(
                'settings.security.biometric_error_title',
                'settings.security.biometric_error_message',
            )
        })

        it('shows the weak-biometric guidance toast when the device lacks a strong biometric', async () => {
            mockEnableBiometrics.mockResolvedValue({
                ok: false,
                reason: 'weak-biometric',
            })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(true)
            })

            expect(success!).toBe(false)
            expect(mockErrorToast).toHaveBeenCalledWith(
                'settings.security.biometric_weak_title',
                'settings.security.biometric_weak_message',
            )
        })

        it('shows the passcode-unlock guidance toast when the level is unconfirmed (iOS Face ID lockout)', async () => {
            mockEnableBiometrics.mockResolvedValue({
                ok: false,
                reason: 'unconfirmed',
            })

            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            let success: boolean
            await act(async () => {
                success = await result.current.handleBiometricToggle(true)
            })

            expect(success!).toBe(false)
            expect(mockErrorToast).toHaveBeenCalledWith(
                'settings.security.biometric_unconfirmed_title',
                'settings.security.biometric_unconfirmed_message',
            )
        })
    })

    describe('handleChangePinPress', () => {
        it('opens the PIN sheet in change_old mode', async () => {
            mockRequestBottomSheet.mockResolvedValue(true)
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            await act(async () => {
                await result.current.handleChangePinPress()
            })

            expect(mockRequestBottomSheet).toHaveBeenCalled()
            expect(mockSetPreference).toHaveBeenCalled()
        })
    })

    describe('handleAssetFreezeToggle', () => {
        it('should set asset freeze support preference when toggled on', async () => {
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            act(() => {
                result.current.handleAssetFreezeToggle(true)
            })

            expect(mockSetPreference).toHaveBeenCalledWith(
                'asset-freeze-support-enabled',
                true,
            )
        })

        it('should clear asset freeze support preference when toggled off', async () => {
            const { result } = renderHook(() => useSettingsSecurityScreen())

            await waitFor(() => {
                expect(mockCheckPinEnabled).toHaveBeenCalled()
            })

            act(() => {
                result.current.handleAssetFreezeToggle(false)
            })

            expect(mockSetPreference).toHaveBeenCalledWith(
                'asset-freeze-support-enabled',
                false,
            )
        })
    })

    describe('pin capability', () => {
        beforeEach(() => {
            mockRemoteFlags['enable-motion-lock'] = true
            mockRemoteFlags['enable-duress-pin'] = true
        })

        it('offers PIN, shake to lock and duress PIN where the platform has a PIN', () => {
            const { result } = renderHook(() => useSettingsSecurityScreen())

            expect(result.current.isPinFeatureEnabled).toBe(true)
            expect(result.current.isShakeToLockFeatureEnabled).toBe(true)
            expect(result.current.isDuressPinFeatureEnabled).toBe(true)
        })

        it('sets the duress PIN without an unlock attempt', async () => {
            mockRequestBottomSheet.mockImplementation(async ({ contents }) => {
                await contents.props.onPinConfirmed('111111')
                return true
            })
            mockCheckPinEnabled.mockResolvedValue(true)
            const { result } = renderHook(() => useSettingsSecurityScreen())
            await waitFor(() =>
                expect(result.current.canToggleDuressPin).toBe(true),
            )

            await act(() => result.current.handleDuressPinToggle(true))

            expect(mockSaveDuressPin).toHaveBeenCalledExactlyOnceWith('111111')
            expect(mockVerifyPin).not.toHaveBeenCalled()
            expect(result.current.isDuressPinEnabled).toBe(true)
        })

        it('offers the duress PIN switch only once it is known whether one is set', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)
            const read = Promise.withResolvers<boolean>()
            mockCheckDuressPinEnabled.mockReturnValue(read.promise)
            const { result } = renderHook(() => useSettingsSecurityScreen())
            await waitFor(() => expect(result.current.isPinEnabled).toBe(true))

            expect(result.current.canToggleDuressPin).toBe(false)

            await act(async () => read.resolve(true))
            expect(result.current.canToggleDuressPin).toBe(true)
            expect(result.current.isDuressPinEnabled).toBe(true)
        })

        it('keeps the duress PIN switch off limits when the read fails', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)
            mockCheckDuressPinEnabled.mockRejectedValue(new Error('keystore'))
            const { result } = renderHook(() => useSettingsSecurityScreen())
            await waitFor(() => expect(result.current.isPinEnabled).toBe(true))

            expect(result.current.canToggleDuressPin).toBe(false)
        })

        it.each([
            ['PIN', 'handlePinToggle', mockSavePin],
            ['duress PIN', 'handleDuressPinToggle', mockSaveDuressPin],
        ] as const)(
            'shows the error when the %s cannot be removed',
            async (_, toggle, remove) => {
                const error = new Error('keystore')
                remove.mockRejectedValueOnce(error)
                mockRequestBottomSheet.mockResolvedValue(true)
                const { result } = renderHook(() => useSettingsSecurityScreen())

                await act(() => result.current[toggle](false))

                expect(mockShowError).toHaveBeenCalledWith(error)
                expect(mockSetPreference).not.toHaveBeenCalled()
            },
        )

        it('hides every PIN feature when the platform has no PIN, even with the remote flags on', () => {
            mockRouteCapabilities.pin = false

            const { result } = renderHook(() => useSettingsSecurityScreen())

            expect(result.current.isPinFeatureEnabled).toBe(false)
            expect(result.current.isShakeToLockFeatureEnabled).toBe(false)
            expect(result.current.isDuressPinFeatureEnabled).toBe(false)
        })

        it('keeps the advanced panel collapsed on web when only PIN features were flagged on', () => {
            mockRouteCapabilities.pin = false

            const { result } = renderHook(() => useSettingsSecurityScreen())

            expect(result.current.isAdvancedSecurityEnabled).toBe(false)
        })
    })
})
