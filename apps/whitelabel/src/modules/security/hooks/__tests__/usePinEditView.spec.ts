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
import type { BiometricUnlockOutcome } from '@perawallet/wallet-core-security'

const mocks = vi.hoisted(() => ({
    verifyPin: vi.fn(),
    savePin: vi.fn(),
    resetFailedAttempts: vi.fn(),
    isLockedOut: false,
    checkBiometricsEnabled: vi.fn(),
    isBiometricsEnabled: true,
    unlockWithBiometrics: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: () => ({
        savePin: mocks.savePin,
        verifyPin: mocks.verifyPin,
        resetFailedAttempts: mocks.resetFailedAttempts,
        isLockedOut: mocks.isLockedOut,
    }),
    useBiometrics: () => ({
        checkBiometricsEnabled: mocks.checkBiometricsEnabled,
        isEnabled: mocks.isBiometricsEnabled,
        unlockWithBiometrics: mocks.unlockWithBiometrics,
    }),
}))

import { usePinEditView } from '../usePinEditView'

const flush = async () => {
    await act(async () => {
        await Promise.resolve()
        await Promise.resolve()
    })
}

describe('usePinEditView biometric auto-prompt (verify)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isLockedOut = false
        mocks.isBiometricsEnabled = true
    })

    it('auto-prompts without waiting on a separate enabled check', async () => {
        // Never resolves: a revert to awaiting a reconcile here would hang.
        mocks.checkBiometricsEnabled.mockReturnValue(new Promise(() => {}))
        mocks.unlockWithBiometrics.mockResolvedValue({ kind: 'ok' })

        const onSuccess = vi.fn()
        renderHook(() => usePinEditView({ mode: 'verify', onSuccess }))

        await flush()

        expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('does not prompt when biometrics are not enabled', async () => {
        mocks.isBiometricsEnabled = false
        mocks.checkBiometricsEnabled.mockResolvedValue(true)
        mocks.unlockWithBiometrics.mockResolvedValue({ kind: 'ok' })

        const onSuccess = vi.fn()
        renderHook(() => usePinEditView({ mode: 'verify', onSuccess }))

        await flush()

        expect(onSuccess).not.toHaveBeenCalled()
    })

    it('prompts once the enabled flag turns true after the sheet opened', async () => {
        mocks.isBiometricsEnabled = false
        mocks.unlockWithBiometrics.mockResolvedValue({ kind: 'mismatch' })

        const { rerender } = renderHook(() =>
            usePinEditView({ mode: 'verify', onSuccess: vi.fn() }),
        )
        await flush()
        expect(mocks.unlockWithBiometrics).not.toHaveBeenCalled()

        mocks.isBiometricsEnabled = true
        rerender()
        await flush()

        expect(mocks.unlockWithBiometrics).toHaveBeenCalledTimes(1)
    })

    it('keeps an in-flight success when the enabled flag flickers', async () => {
        let resolveAuth: (value: BiometricUnlockOutcome) => void = () => {}
        mocks.unlockWithBiometrics.mockReturnValue(
            new Promise<BiometricUnlockOutcome>(resolve => {
                resolveAuth = resolve
            }),
        )

        const onSuccess = vi.fn()
        const { rerender } = renderHook(() =>
            usePinEditView({ mode: 'verify', onSuccess }),
        )
        await flush()

        mocks.isBiometricsEnabled = false
        rerender()
        mocks.isBiometricsEnabled = true
        rerender()
        await act(async () => {
            resolveAuth({ kind: 'ok' })
            await Promise.resolve()
        })

        expect(mocks.unlockWithBiometrics).toHaveBeenCalledTimes(1)
        expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('completes on biometric success even when re-rendered mid-prompt', async () => {
        let resolveAuth: (value: BiometricUnlockOutcome) => void = () => {}
        mocks.unlockWithBiometrics.mockReturnValue(
            new Promise<BiometricUnlockOutcome>(resolve => {
                resolveAuth = resolve
            }),
        )

        const onSuccessA = vi.fn()
        const onSuccessB = vi.fn()

        const { rerender } = renderHook(
            ({ onSuccess }: { onSuccess: () => void }) =>
                usePinEditView({ mode: 'verify', onSuccess }),
            { initialProps: { onSuccess: onSuccessA } },
        )

        await flush()
        expect(mocks.unlockWithBiometrics).toHaveBeenCalledTimes(1)

        // An unrelated re-render with a fresh onSuccess identity (as the bottom
        // sheet does) must not cancel the in-flight prompt or re-fire it.
        rerender({ onSuccess: onSuccessB })

        await act(async () => {
            resolveAuth({ kind: 'ok' })
            await Promise.resolve()
        })

        expect(mocks.unlockWithBiometrics).toHaveBeenCalledTimes(1)
        expect(onSuccessB).toHaveBeenCalledTimes(1)
        expect(mocks.resetFailedAttempts).toHaveBeenCalledTimes(1)
    })

    it('disables the pad between a passed fingerprint and the outcome', async () => {
        let settle: (outcome: { kind: string }) => void = () => undefined
        mocks.unlockWithBiometrics.mockImplementation(
            (_prompt, options?: { onAuthenticated?: () => void }) => {
                options?.onAuthenticated?.()
                return new Promise(resolve => {
                    settle = resolve
                })
            },
        )

        const { result } = renderHook(() =>
            usePinEditView({ mode: 'verify', onSuccess: vi.fn() }),
        )
        await flush()
        expect(result.current.isDisabled).toBe(true)
        expect(result.current.isBiometricUnlockInProgress).toBe(true)

        await act(async () => settle({ kind: 'mismatch' }))

        expect(result.current.isDisabled).toBe(false)
        expect(result.current.isBiometricUnlockInProgress).toBe(false)
    })

    it('does not call onSuccess when the token unwrap does not succeed', async () => {
        mocks.unlockWithBiometrics.mockResolvedValue({ kind: 'mismatch' })

        const onSuccess = vi.fn()
        renderHook(() => usePinEditView({ mode: 'verify', onSuccess }))

        await flush()

        expect(mocks.unlockWithBiometrics).toHaveBeenCalledTimes(1)
        expect(onSuccess).not.toHaveBeenCalled()
    })
})

describe('usePinEditView PIN steps', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.isLockedOut = false
        mocks.isBiometricsEnabled = false
    })

    it('saves the PIN once the confirmation matches', async () => {
        mocks.savePin.mockResolvedValue(undefined)
        const onSuccess = vi.fn()
        const { result } = renderHook(() =>
            usePinEditView({ mode: 'setup', onSuccess }),
        )
        const setupTitle = result.current.title

        act(() => result.current.handlePinComplete('123456'))
        expect(result.current.title).not.toBe(setupTitle)
        await act(() => result.current.handlePinComplete('123456'))

        expect(mocks.savePin).toHaveBeenCalledExactlyOnceWith('123456')
        expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('shows the error and saves nothing when the confirmation differs', async () => {
        const onSuccess = vi.fn()
        const { result } = renderHook(() =>
            usePinEditView({ mode: 'setup', onSuccess }),
        )

        act(() => result.current.handlePinComplete('123456'))
        await act(() => result.current.handlePinComplete('654321'))

        expect(result.current.hasError).toBe(true)
        expect(mocks.savePin).not.toHaveBeenCalled()
        expect(onSuccess).not.toHaveBeenCalled()
    })

    it('drops the first entry on a mismatch, so a retry chooses again', async () => {
        mocks.savePin.mockResolvedValue(undefined)
        const onSuccess = vi.fn()
        const { result } = renderHook(() =>
            usePinEditView({ mode: 'setup', onSuccess }),
        )

        act(() => result.current.handlePinComplete('123456'))
        await act(() => result.current.handlePinComplete('654321'))

        expect(result.current.mode).toBe('setup')

        act(() => result.current.handlePinComplete('111111'))
        await act(() => result.current.handlePinComplete('111111'))

        expect(mocks.savePin).toHaveBeenCalledExactlyOnceWith('111111')
        expect(onSuccess).toHaveBeenCalledTimes(1)
    })

    it('moves from the current PIN to choosing a new one once verified', async () => {
        mocks.verifyPin.mockResolvedValue({ kind: 'ok' })
        const { result } = renderHook(() =>
            usePinEditView({ mode: 'change_old' }),
        )
        const changeTitle = result.current.title

        await act(() => result.current.handlePinComplete('123456'))

        expect(result.current.title).not.toBe(changeTitle)
        expect(result.current.mode).toBe('setup')
        expect(result.current.hasError).toBe(false)
    })

    it('shows the error when the PIN to verify is wrong', async () => {
        mocks.verifyPin.mockResolvedValue({ kind: 'fail' })
        const onSuccess = vi.fn()
        const { result } = renderHook(() =>
            usePinEditView({ mode: 'verify', onSuccess }),
        )

        await act(() => result.current.handlePinComplete('000000'))

        expect(result.current.hasError).toBe(true)
        expect(onSuccess).not.toHaveBeenCalled()

        act(() => result.current.clearError())
        expect(result.current.hasError).toBe(false)
    })
})
