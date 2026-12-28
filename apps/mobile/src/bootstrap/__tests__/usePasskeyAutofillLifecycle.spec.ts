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

import { AppState, Platform } from 'react-native'
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    invalidateQueries: vi.fn(async () => {}),
    reconcileKeystore: vi.fn(async () => ({ failedIds: [] as string[] })),
    onPasskeyAuthenticated: vi.fn(),
    bootstrapPasskeyAutofill: vi.fn(async () => {}),
    liquidAuth: false,
    accountsListener: undefined as
        | undefined
        | ((state: object, previous: object) => void),
    publishLoginIdentities: vi.fn(async () => {}),
    clearLoginIdentities: vi.fn(async () => {}),
    isProd: false,
    isPasswordManagerEnabled: true,
    keystoreState: { keys: [] as object[] },
    keystoreListener: (() => undefined) as () => void,
}))

vi.mock('@perawallet/wallet-core-passkeys', () => ({
    bootstrapPasskeyAutofill: mocks.bootstrapPasskeyAutofill,
    passkeysQueryKeyRoot: ['passkeys'],
}))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    getPasskeyAnchorSeedIds: vi.fn(),
    useAccountsStore: {
        subscribe: (listener: typeof mocks.accountsListener) => {
            mocks.accountsListener = listener
            return vi.fn()
        },
        persist: { onFinishHydration: () => vi.fn() },
    },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        chains: {
            list: () => [{ id: 'algorand' }],
            capabilities: () => ({ liquidAuth: mocks.liquidAuth }),
        },
        passkeyAutofill: {
            onPasskeyAdded: () => ({ remove: vi.fn() }),
            onPasskeyAuthenticated: mocks.onPasskeyAuthenticated,
        },
    }),
    getKeystoreStore: () => ({
        state: mocks.keystoreState,
        subscribe: (listener: () => void) => {
            mocks.keystoreListener = listener
            return { unsubscribe: vi.fn() }
        },
    }),
    isReplacementKeystore: () => false,
    reconcileKeystore: mocks.reconcileKeystore,
}))

vi.mock('@providers/queryClient', () => ({
    queryClient: { invalidateQueries: mocks.invalidateQueries },
}))

vi.mock('@perawallet/wallet-core-passwords', () => ({
    publishLoginIdentities: mocks.publishLoginIdentities,
    clearLoginIdentities: mocks.clearLoginIdentities,
}))
vi.mock('@perawallet/wallet-core-config', () => ({
    get isProd() {
        return mocks.isProd
    },
}))
vi.mock('@hooks/useIsPasswordManagerEnabled', () => ({
    useIsPasswordManagerEnabled: () => mocks.isPasswordManagerEnabled,
}))

const setKeyCount = (count: number) => {
    mocks.keystoreState.keys = Array.from({ length: count }, () => ({}))
    mocks.keystoreListener()
}

import { usePasskeyAutofillLifecycle } from '../passkey-autofill'

describe('usePasskeyAutofillLifecycle', () => {
    let appStateListener: ((state: string) => void) | undefined

    beforeEach(() => {
        vi.clearAllMocks()
        mocks.liquidAuth = false
        mocks.isProd = false
        mocks.isPasswordManagerEnabled = true
        mocks.keystoreState.keys = []
        Platform.OS = 'ios'
        mocks.onPasskeyAuthenticated.mockReturnValue({ remove: vi.fn() })
        vi.spyOn(AppState, 'addEventListener').mockImplementation(
            (_event, handler) => {
                appStateListener = handler as (state: string) => void
                return { remove: vi.fn() } as ReturnType<
                    typeof AppState.addEventListener
                >
            },
        )
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('refetches the passkey list when the app returns to the foreground', () => {
        renderHook(() => usePasskeyAutofillLifecycle())

        appStateListener?.('active')

        expect(mocks.reconcileKeystore).toHaveBeenCalledTimes(1)
        expect(mocks.invalidateQueries).toHaveBeenCalledWith({
            queryKey: ['passkeys'],
        })
    })

    it('refetches the passkey list when the native side reports a sign-in', () => {
        renderHook(() => usePasskeyAutofillLifecycle())
        const onAuthenticated = mocks.onPasskeyAuthenticated.mock
            .calls[0]?.[0] as () => void

        onAuthenticated()

        expect(mocks.invalidateQueries).toHaveBeenCalledWith({
            queryKey: ['passkeys'],
        })
    })

    it('refreshes only the bootstrap when accounts change', async () => {
        mocks.liquidAuth = true
        renderHook(() => usePasskeyAutofillLifecycle())

        mocks.accountsListener?.({ accounts: [] }, { accounts: [] })
        await vi.waitFor(() =>
            expect(mocks.bootstrapPasskeyAutofill).toHaveBeenCalledTimes(1),
        )

        expect(mocks.reconcileKeystore).not.toHaveBeenCalled()
        expect(mocks.invalidateQueries).not.toHaveBeenCalled()
    })

    it('leaves the passkey list alone when the app goes to the background', () => {
        renderHook(() => usePasskeyAutofillLifecycle())

        appStateListener?.('background')

        expect(mocks.invalidateQueries).not.toHaveBeenCalled()
    })

    it('republishes password identities on foreground when enabled on iOS', () => {
        renderHook(() => usePasskeyAutofillLifecycle())

        appStateListener?.('active')

        expect(mocks.publishLoginIdentities).toHaveBeenCalledTimes(1)
        expect(mocks.clearLoginIdentities).not.toHaveBeenCalled()
    })

    it('publishes an empty set instead when the flag is off', () => {
        mocks.isPasswordManagerEnabled = false
        renderHook(() => usePasskeyAutofillLifecycle())
        mocks.clearLoginIdentities.mockClear()

        appStateListener?.('active')

        expect(mocks.clearLoginIdentities).toHaveBeenCalledTimes(1)
        expect(mocks.publishLoginIdentities).not.toHaveBeenCalled()
    })

    it('never touches the vault on Android', () => {
        Platform.OS = 'android'
        renderHook(() => usePasskeyAutofillLifecycle())

        appStateListener?.('active')

        expect(mocks.publishLoginIdentities).not.toHaveBeenCalled()
        expect(mocks.clearLoginIdentities).not.toHaveBeenCalled()
    })

    it('leaves the OS index alone in production', () => {
        mocks.isProd = true
        mocks.isPasswordManagerEnabled = false
        renderHook(() => usePasskeyAutofillLifecycle())

        appStateListener?.('active')

        expect(mocks.publishLoginIdentities).not.toHaveBeenCalled()
        expect(mocks.clearLoginIdentities).not.toHaveBeenCalled()
    })

    it('publishes once when keys hydrate but not on later key-count changes', () => {
        renderHook(() => usePasskeyAutofillLifecycle())

        act(() => setKeyCount(3))
        expect(mocks.publishLoginIdentities).toHaveBeenCalledTimes(1)

        act(() => setKeyCount(5))
        expect(mocks.publishLoginIdentities).toHaveBeenCalledTimes(1)
        expect(mocks.reconcileKeystore).toHaveBeenCalledTimes(2)
    })

    it('clears the index when the flag flips off mid-session', () => {
        const { rerender } = renderHook(() => usePasskeyAutofillLifecycle())
        mocks.clearLoginIdentities.mockClear()

        mocks.isPasswordManagerEnabled = false
        rerender()

        expect(mocks.clearLoginIdentities).toHaveBeenCalledTimes(1)
    })

    it('does not publish an empty set on launch before keys have hydrated', () => {
        renderHook(() => usePasskeyAutofillLifecycle())

        expect(mocks.publishLoginIdentities).not.toHaveBeenCalled()
    })
})
