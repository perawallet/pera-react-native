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
    requirePinVerification: vi.fn(),
    enableBiometrics: vi.fn(),
    disableBiometrics: vi.fn(),
    biometrics: { isEnabled: false, isAvailable: true },
}))

vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => mocks.requirePinVerification,
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    useBiometrics: () => ({
        ...mocks.biometrics,
        enableBiometrics: mocks.enableBiometrics,
        disableBiometrics: mocks.disableBiometrics,
    }),
}))

import { useSettingsSecurityScreen } from '../useSettingsSecurityScreen'

describe('useSettingsSecurityScreen', () => {
    beforeEach(() => {
        mocks.biometrics = { isEnabled: false, isAvailable: true }
        mocks.requirePinVerification.mockResolvedValue(true)
        mocks.enableBiometrics.mockResolvedValue({ ok: true })
        mocks.disableBiometrics.mockResolvedValue(undefined)
    })

    it('asks for the PIN before turning biometrics on', async () => {
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(
            mocks.requirePinVerification.mock.invocationCallOrder[0],
        ).toBeLessThan(mocks.enableBiometrics.mock.invocationCallOrder[0]!)
        expect(result.current.biometricsError).toBeNull()
    })

    it('leaves biometrics off when the PIN is not verified', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(mocks.enableBiometrics).not.toHaveBeenCalled()
    })

    it('explains a failed enable instead of throwing', async () => {
        mocks.enableBiometrics.mockResolvedValue({ ok: false, reason: 'error' })
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(result.current.biometricsError).toBe(
            'settings.security.biometrics_error',
        )
    })

    it('says nothing when the user declines the prompt', async () => {
        mocks.enableBiometrics.mockResolvedValue({
            ok: false,
            reason: 'declined',
        })
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(result.current.biometricsError).toBeNull()
    })

    it('treats a thrown enable as a failure', async () => {
        mocks.enableBiometrics.mockRejectedValue(new Error('native'))
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(result.current.biometricsError).toBe(
            'settings.security.biometrics_error',
        )
    })

    it('turns biometrics off without a PIN', async () => {
        mocks.biometrics = { isEnabled: true, isAvailable: true }
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() => result.current.toggleBiometrics())

        expect(mocks.disableBiometrics).toHaveBeenCalledTimes(1)
        expect(mocks.requirePinVerification).not.toHaveBeenCalled()
    })

    it('runs one toggle for a double tap', async () => {
        const { result } = renderHook(() => useSettingsSecurityScreen())

        await act(() =>
            Promise.all([
                result.current.toggleBiometrics(),
                result.current.toggleBiometrics(),
            ]),
        )

        expect(mocks.requirePinVerification).toHaveBeenCalledTimes(1)
        expect(mocks.enableBiometrics).toHaveBeenCalledTimes(1)
    })

    it('shows the change-passcode pad and reports a finished change', () => {
        const { result } = renderHook(() => useSettingsSecurityScreen())

        act(() => result.current.startChangePasscode())
        expect(result.current.isChangingPasscode).toBe(true)

        act(() => result.current.finishChangePasscode())
        expect(result.current.isChangingPasscode).toBe(false)
        expect(result.current.hasChangedPasscode).toBe(true)
    })

    it('reports no change when the change is cancelled', () => {
        const { result } = renderHook(() => useSettingsSecurityScreen())

        act(() => result.current.startChangePasscode())
        act(() => result.current.cancelChangePasscode())

        expect(result.current.isChangingPasscode).toBe(false)
        expect(result.current.hasChangedPasscode).toBe(false)
    })
})
