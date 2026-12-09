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

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    hasAccounts: true,
    isPinEnabled: false,
    savePin: vi.fn(),
    navigation: {
        navigate: vi.fn(),
        replace: vi.fn(),
        reset: vi.fn(),
        push: vi.fn(),
    },
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useHasAccounts: () => mocks.hasAccounts,
    // Called by i18n on load, reached through the onboarding barrel.
    setAccountNameTemplates: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-security', () => {
    const checkPinEnabled = () => Promise.resolve(mocks.isPinEnabled)
    return {
        PIN_LENGTH: 6,
        usePinCode: () => ({ savePin: mocks.savePin, checkPinEnabled }),
    }
})

import { useOnboardingStore } from '@modules/onboarding'
import { useRootRoute } from '@navigation/useRootRoute'
import { useSetPasscodeScreen } from '../useSetPasscodeScreen'

const PIN = '123456'
const OTHER_PIN = '654321'

type Result = { current: ReturnType<typeof useSetPasscodeScreen> }

const type = (result: Result, digits: string) =>
    act(() => {
        for (const digit of digits) result.current.onDigit(digit)
    })

// Completion lands after a short delay, and the next step starts empty.
const enter = async (result: Result, pin: string) => {
    type(result, pin)
    await waitFor(() => expect(result.current.filledCount).toBe(0))
}

describe('useSetPasscodeScreen', () => {
    beforeEach(() => {
        mocks.hasAccounts = true
        mocks.isPinEnabled = false
        mocks.savePin.mockImplementation(async () => {
            mocks.isPinEnabled = true
        })
        useOnboardingStore.getState().resetState()
    })

    it('moves to confirm once a full PIN is entered', async () => {
        const { result } = renderHook(() => useSetPasscodeScreen())
        expect(result.current.step).toBe('enter')

        await enter(result, PIN)

        expect(result.current.step).toBe('confirm')
        expect(result.current.error).toBeNull()
    })

    it('goes back to enter with a mismatch error and saves nothing when the confirmation differs', async () => {
        const { result } = renderHook(() => useSetPasscodeScreen())

        await enter(result, PIN)
        await enter(result, OTHER_PIN)

        expect(result.current.step).toBe('enter')
        expect(result.current.error).toBe('mismatch')
        expect(mocks.savePin).not.toHaveBeenCalled()
    })

    it('clears the mismatch error once the user types again', async () => {
        const { result } = renderHook(() => useSetPasscodeScreen())
        await enter(result, PIN)
        await enter(result, OTHER_PIN)

        type(result, '1')

        expect(result.current.error).toBeNull()
    })

    it('saves the PIN once and continues to biometrics on a matching confirmation', async () => {
        const { result } = renderHook(() => useSetPasscodeScreen())

        await enter(result, PIN)
        type(result, PIN)

        await waitFor(() =>
            expect(mocks.navigation.replace).toHaveBeenCalledWith(
                'EnableBiometrics',
            ),
        )
        expect(mocks.savePin).toHaveBeenCalledExactlyOnceWith(PIN)
    })

    it('never puts the digits in navigation params', async () => {
        const { result } = renderHook(() => useSetPasscodeScreen())

        await enter(result, PIN)
        type(result, PIN)
        await waitFor(() => expect(mocks.navigation.replace).toHaveBeenCalled())

        const calls = Object.values(mocks.navigation).flatMap(
            fn => fn.mock.calls,
        )
        expect(JSON.stringify(calls)).not.toContain(PIN)
    })

    it('stays on the screen with an error when saving fails', async () => {
        mocks.savePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useSetPasscodeScreen())

        await enter(result, PIN)
        type(result, PIN)

        await waitFor(() => expect(result.current.error).toBe('save-failed'))
        expect(result.current.step).toBe('enter')
        expect(mocks.navigation.replace).not.toHaveBeenCalled()
    })

    // A wallet created and then killed before a passcode was set relaunches
    // here with the flow not running; without starting it, finishing the flow
    // would never re-check the PIN and the root would stay on onboarding.
    it('continues the flow on the relaunch path and reaches Main when it finishes', async () => {
        const { result } = renderHook(() => ({
            root: useRootRoute(),
            screen: useSetPasscodeScreen(),
        }))
        await waitFor(() =>
            expect(result.current.root).toEqual({
                route: 'onboarding',
                onboardingInitial: 'SetPasscode',
            }),
        )
        expect(useOnboardingStore.getState().isOnboarding).toBe(true)

        act(() => {
            for (const digit of PIN) result.current.screen.onDigit(digit)
        })
        await waitFor(() => expect(result.current.screen.step).toBe('confirm'))
        act(() => {
            for (const digit of PIN) result.current.screen.onDigit(digit)
        })
        await waitFor(() =>
            expect(mocks.navigation.replace).toHaveBeenCalledWith(
                'EnableBiometrics',
            ),
        )
        expect(result.current.root).toMatchObject({ route: 'onboarding' })

        act(() => useOnboardingStore.getState().finish())

        await waitFor(() =>
            expect(result.current.root).toEqual({ route: 'main' }),
        )
    })
})
