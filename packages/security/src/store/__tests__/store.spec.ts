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
import { renderHook, act } from '@testing-library/react'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { EXPIRED_AUTO_LOCK_START } from '../../autoLock'

const registerStoreMock = vi.hoisted(() => vi.fn())

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: registerStoreMock,
        createPersistStorage: createMockPersistStorage,
    }
})

describe('services/security/store', () => {
    beforeEach(async () => {
        vi.resetModules()
    })

    test('initSecurityStore initializes the store with defaults', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        expect(result.current.failedAttempts).toBe(0)
        expect(result.current.lockout).toBeNull()
        expect(result.current.autoLockStartedAt).toBeNull()
    })

    test('setAutoLockStartedAt updates auto lock time', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        const start = {
            wallNowMs: Date.now(),
            monotonic: { bootId: 'boot-1', elapsedMs: 5_000 },
        }

        act(() => {
            result.current.setAutoLockStartedAt(start)
        })

        expect(result.current.autoLockStartedAt).toEqual(start)

        act(() => {
            result.current.setAutoLockStartedAt(null)
        })

        expect(result.current.autoLockStartedAt).toBeNull()
    })

    test('rehydration maps an unreadable autoLockStartedAt to an expired start so auto-lock fails closed', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        for (const tampered of [
            Date.now() - 1000, // epoch ms written by the previous build
            -1,
            'not-a-number',
            { wallNowMs: -1, monotonic: null },
            { wallNowMs: 1, monotonic: { bootId: '', elapsedMs: 1 } },
        ]) {
            vi.resetModules()
            getProvider().keyValueStorage.setItem(
                'security-store',
                JSON.stringify({
                    state: { autoLockStartedAt: tampered },
                    version: 1,
                }),
            )
            const { useSecurityStore } = await import('../store')
            expect(useSecurityStore.getState().autoLockStartedAt).toEqual(
                EXPIRED_AUTO_LOCK_START,
            )
        }
    })

    test('rehydration preserves a valid autoLockStartedAt', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const start = {
            wallNowMs: Date.now() - 1000,
            monotonic: { bootId: 'boot-1', elapsedMs: 5_000 },
        }
        getProvider().keyValueStorage.setItem(
            'security-store',
            JSON.stringify({ state: { autoLockStartedAt: start }, version: 1 }),
        )
        const { useSecurityStore } = await import('../store')
        expect(useSecurityStore.getState().autoLockStartedAt).toEqual(start)
    })

    test('incrementFailedAttempts increases the counter', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        expect(result.current.failedAttempts).toBe(0)

        act(() => {
            result.current.incrementFailedAttempts()
        })

        expect(result.current.failedAttempts).toBe(1)

        act(() => {
            result.current.incrementFailedAttempts()
        })

        expect(result.current.failedAttempts).toBe(2)
    })

    test('resetFailedAttempts resets the counter to zero', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        act(() => {
            result.current.incrementFailedAttempts()
            result.current.incrementFailedAttempts()
            result.current.incrementFailedAttempts()
        })

        expect(result.current.failedAttempts).toBe(3)

        act(() => {
            result.current.resetFailedAttempts()
        })

        expect(result.current.failedAttempts).toBe(0)
    })

    test('setLockout updates the lockout deadline', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        const lockout = {
            lockoutEndTime: Date.now() + 30000,
            monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
        }

        act(() => {
            result.current.setLockout(lockout)
        })

        expect(result.current.lockout).toEqual(lockout)

        act(() => {
            result.current.setLockout(null)
        })

        expect(result.current.lockout).toBeNull()
    })

    test('reset restores initial state', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        act(() => {
            result.current.incrementFailedAttempts()
            result.current.setLockout({
                lockoutEndTime: Date.now(),
                monotonicLockout: null,
            })
            result.current.setAutoLockStartedAt({
                wallNowMs: Date.now(),
                monotonic: null,
            })
        })

        expect(result.current.failedAttempts).toBe(1)

        act(() => {
            result.current.resetState()
        })

        expect(result.current.failedAttempts).toBe(0)
        expect(result.current.lockout).toBeNull()
        expect(result.current.autoLockStartedAt).toBeNull()
    })

    test('isAppLockActive starts locked so a pre-listener read fails closed', async () => {
        const { useSecurityStore } = await import('../store')

        expect(useSecurityStore.getState().isAppLockActive).toBe(true)
    })

    test('setAppLockActive toggles the transient overlay flag', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        const { result } = renderHook(() => useSecurityStore())

        expect(result.current.isAppLockActive).toBe(false)

        act(() => {
            result.current.setAppLockActive(true)
        })
        expect(result.current.isAppLockActive).toBe(true)

        act(() => {
            result.current.setAppLockActive(false)
        })
        expect(result.current.isAppLockActive).toBe(false)
    })

    test('isAppLockActive is never persisted', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useSecurityStore } = await import('../store')

        act(() => {
            useSecurityStore.getState().setAppLockActive(true)
        })

        const raw = getProvider().keyValueStorage.getItem(
            'security-store',
        ) as Nullable<string>
        const persisted = raw ? JSON.parse(raw) : null
        expect(persisted?.state).not.toHaveProperty('isAppLockActive')
    })

    test('setBiometricsEnabled shares the flag across every consumer', async () => {
        const { useSecurityStore } = await import('../store')

        useSecurityStore.getState().resetState()

        // Two independent subscribers stand in for Settings and the lock screen:
        // a reconcile in one has to be visible to the other.
        const settings = renderHook(() =>
            useSecurityStore(state => state.isBiometricsEnabled),
        )
        const lockScreen = renderHook(() =>
            useSecurityStore(state => state.isBiometricsEnabled),
        )

        expect(settings.result.current).toBe(false)

        act(() => {
            useSecurityStore.getState().setBiometricsEnabled(true)
        })
        expect(settings.result.current).toBe(true)
        expect(lockScreen.result.current).toBe(true)

        act(() => {
            useSecurityStore.getState().setBiometricsEnabled(false)
        })
        expect(settings.result.current).toBe(false)
        expect(lockScreen.result.current).toBe(false)
    })

    test('isBiometricsEnabled is never persisted', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useSecurityStore } = await import('../store')

        act(() => {
            useSecurityStore.getState().setBiometricsEnabled(true)
        })

        // The keystore is the source of truth; a persisted copy could outlive a
        // revoked enrollment and re-arm the toggle on next launch.
        const raw = getProvider().keyValueStorage.getItem(
            'security-store',
        ) as Nullable<string>
        const persisted = raw ? JSON.parse(raw) : null
        expect(persisted?.state).not.toHaveProperty('isBiometricsEnabled')
    })

    test('resetState clears the transient overlay flag', async () => {
        const { useSecurityStore } = await import('../store')

        act(() => {
            useSecurityStore.getState().setAppLockActive(true)
        })
        act(() => {
            useSecurityStore.getState().resetState()
        })

        expect(useSecurityStore.getState().isAppLockActive).toBe(false)
    })

    test('rehydration keeps a persisted rebind-required reason', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        getProvider().keyValueStorage.setItem(
            'security-store',
            JSON.stringify({
                state: { biometricsDisabledReason: 'rebind-required' },
                version: 1,
            }),
        )
        const { useSecurityStore } = await import('../store')
        expect(useSecurityStore.getState().biometricsDisabledReason).toBe(
            'rebind-required',
        )
    })

    test('rehydration drops an unrecognised disabled reason', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        getProvider().keyValueStorage.setItem(
            'security-store',
            JSON.stringify({
                state: { biometricsDisabledReason: 'something-new' },
                version: 1,
            }),
        )
        const { useSecurityStore } = await import('../store')
        expect(useSecurityStore.getState().biometricsDisabledReason).toBeNull()
    })

    test('biometricUnwrapFailures survives a restart', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useSecurityStore } = await import('../store')

        act(() => {
            useSecurityStore.getState().setBiometricUnwrapFailures(2)
        })

        vi.resetModules()
        const raw = getProvider().keyValueStorage.getItem(
            'security-store',
        ) as Nullable<string>
        expect(raw && JSON.parse(raw).state.biometricUnwrapFailures).toBe(2)
        const { useSecurityStore: rehydrated } = await import('../store')
        expect(rehydrated.getState().biometricUnwrapFailures).toBe(2)
    })

    test('rehydration coerces a tampered biometricUnwrapFailures to zero', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        for (const tampered of [-1, 1.5, 'three', null]) {
            vi.resetModules()
            getProvider().keyValueStorage.setItem(
                'security-store',
                JSON.stringify({
                    state: { biometricUnwrapFailures: tampered },
                    version: 1,
                }),
            )
            const { useSecurityStore } = await import('../store')
            expect(useSecurityStore.getState().biometricUnwrapFailures).toBe(0)
        }
    })

    test('isBiometricRearmPending survives a restart and reset clears it', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        const { useSecurityStore } = await import('../store')

        act(() => {
            useSecurityStore.getState().setBiometricRearmPending(true)
        })

        vi.resetModules()
        const { useSecurityStore: rehydrated } = await import('../store')
        expect(rehydrated.getState().isBiometricRearmPending).toBe(true)

        act(() => {
            rehydrated.getState().resetState()
        })
        expect(rehydrated.getState().isBiometricRearmPending).toBe(false)
        const raw = getProvider().keyValueStorage.getItem(
            'security-store',
        ) as Nullable<string>
        expect(raw && JSON.parse(raw).state.isBiometricRearmPending).toBe(false)
    })

    test('rehydration coerces a tampered isBiometricRearmPending to false', async () => {
        const { getProvider } =
            await import('@perawallet/wallet-extension-provider')
        for (const tampered of ['yes', 1, null]) {
            vi.resetModules()
            getProvider().keyValueStorage.setItem(
                'security-store',
                JSON.stringify({
                    state: { isBiometricRearmPending: tampered },
                    version: 1,
                }),
            )
            const { useSecurityStore } = await import('../store')
            expect(useSecurityStore.getState().isBiometricRearmPending).toBe(
                false,
            )
        }
    })

    test('an owed Pera 6 PIN survives a restart and settles once', async () => {
        const { useSecurityStore } = await import('../store')
        useSecurityStore.getState().resetState()

        useSecurityStore.getState().settleLegacyPinImport()
        expect(useSecurityStore.getState().legacyPinImport).toBeNull()

        useSecurityStore.getState().oweLegacyPinImport()
        vi.resetModules()
        const { useSecurityStore: rehydrated } = await import('../store')
        expect(rehydrated.getState().legacyPinImport).toBe('owed')

        rehydrated.getState().settleLegacyPinImport()
        expect(rehydrated.getState().legacyPinImport).toBe('settled')
    })

    test('registers resetState and clearStorage callbacks', async () => {
        const { useSecurityStore } = await import('../store')

        const registration = registerStoreMock.mock.calls.at(-1)?.[0]
        expect(registration?.name).toBe('security-store')

        act(() => {
            useSecurityStore.getState().incrementFailedAttempts()
        })
        act(() => registration.resetState())
        expect(useSecurityStore.getState().failedAttempts).toBe(0)

        expect(() => registration.clearStorage()).not.toThrow()
    })
})
