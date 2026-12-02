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
    hasAccounts: false,
    isPinEnabled: false,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useHasAccounts: () => mocks.hasAccounts,
    // Called by i18n on load, reached through the onboarding barrel.
    setAccountNameTemplates: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-security', () => {
    const checkPinEnabled = () => Promise.resolve(mocks.isPinEnabled)
    return { usePinCode: () => ({ checkPinEnabled }) }
})

import { useOnboardingStore } from '@modules/onboarding'
import { useRootRoute } from '../useRootRoute'

describe('useRootRoute', () => {
    beforeEach(() => {
        mocks.hasAccounts = false
        mocks.isPinEnabled = false
        useOnboardingStore.getState().resetState()
    })

    it('is checking until the PIN check resolves', () => {
        const { result } = renderHook(() => useRootRoute())

        expect(result.current).toEqual({ route: 'checking' })
    })

    it('opens Welcome when there is no account', async () => {
        const { result } = renderHook(() => useRootRoute())

        await waitFor(() =>
            expect(result.current).toEqual({
                route: 'onboarding',
                onboardingInitial: 'Welcome',
            }),
        )
    })

    // A wallet created and then killed before a passcode was set must not
    // reopen on Main without a lock.
    it('reopens on SetPasscode when an account exists but no PIN is set', async () => {
        mocks.hasAccounts = true

        const { result } = renderHook(() => useRootRoute())

        await waitFor(() =>
            expect(result.current).toEqual({
                route: 'onboarding',
                onboardingInitial: 'SetPasscode',
            }),
        )
    })

    it('stays on onboarding while the flow runs, even once the PIN is set', async () => {
        mocks.hasAccounts = true
        mocks.isPinEnabled = true
        act(() => useOnboardingStore.getState().start())

        const { result } = renderHook(() => useRootRoute())

        await waitFor(() =>
            expect(result.current).toMatchObject({ route: 'onboarding' }),
        )
    })

    it('opens Main when an account exists and the PIN is set', async () => {
        mocks.hasAccounts = true
        mocks.isPinEnabled = true

        const { result } = renderHook(() => useRootRoute())

        await waitFor(() => expect(result.current).toEqual({ route: 'main' }))
    })

    it('re-checks the PIN when the flow finishes', async () => {
        mocks.hasAccounts = true
        act(() => useOnboardingStore.getState().start())
        const { result } = renderHook(() => useRootRoute())
        await waitFor(() =>
            expect(result.current).toMatchObject({ route: 'onboarding' }),
        )

        mocks.isPinEnabled = true
        act(() => useOnboardingStore.getState().finish())

        await waitFor(() => expect(result.current).toEqual({ route: 'main' }))
    })
})
