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


// @vitest-environment jsdom
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useRemoteConfigBooleanValue } from '../useRemoteConfigBooleanValue'
import { useRemoteConfigOverrides } from '../useRemoteConfigOverrides'

vi.mock('../useRemoteConfigOverrides', () => ({
    useRemoteConfigOverrides: vi.fn(() => ({
        configOverrides: {},
        setConfigOverride: vi.fn(),
    })),
}))

vi.mock('../../utils/areConfigOverridesIgnored', () => ({
    areConfigOverridesIgnored: vi.fn(() => false),
}))

const arrange = () => {
    const state = { value: false }
    const listeners = new Set<() => void>()
    const unsubscribe = vi.fn()
    const remoteConfig = {
        initializeRemoteConfig: vi.fn(),
        getStringValue: vi.fn(),
        getBooleanValue: vi.fn(() => state.value),
        getNumberValue: vi.fn(),
        addActivationListener: vi.fn((listener: () => void) => {
            listeners.add(listener)
            return () => {
                unsubscribe()
                listeners.delete(listener)
            }
        }),
    }
    vi.mocked(getProvider).mockReturnValue({
        remoteConfig,
    } as unknown as ReturnType<typeof getProvider>)
    return { state, listeners, unsubscribe, remoteConfig }
}

describe('remote-config/hooks/useRemoteConfigBooleanValue', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.mocked(useRemoteConfigOverrides).mockReturnValue({
            configOverrides: {},
            setConfigOverride: vi.fn(),
        })
    })

    test('returns the service value for the key and fallback', () => {
        const { state, remoteConfig } = arrange()
        state.value = true

        const { result } = renderHook(() =>
            useRemoteConfigBooleanValue('some_flag', false),
        )

        expect(result.current).toBe(true)
        expect(remoteConfig.getBooleanValue).toHaveBeenCalledWith(
            'some_flag',
            false,
        )
    })

    test('re-renders with the new value when an activation lands', () => {
        const { state, listeners } = arrange()
        const { result } = renderHook(() =>
            useRemoteConfigBooleanValue('some_flag', false),
        )
        expect(result.current).toBe(false)

        state.value = true
        act(() => {
            for (const listener of listeners) listener()
        })

        expect(result.current).toBe(true)
    })

    test('a saved override wins over the service value', () => {
        const { state } = arrange()
        state.value = false
        vi.mocked(useRemoteConfigOverrides).mockReturnValue({
            configOverrides: { some_flag: true },
            setConfigOverride: vi.fn(),
        })

        const { result } = renderHook(() =>
            useRemoteConfigBooleanValue('some_flag', false),
        )

        expect(result.current).toBe(true)
    })

    test('unmounting unsubscribes from activations', () => {
        const { unsubscribe } = arrange()
        const { unmount } = renderHook(() =>
            useRemoteConfigBooleanValue('some_flag', false),
        )

        unmount()

        expect(unsubscribe).toHaveBeenCalledTimes(1)
    })
})
