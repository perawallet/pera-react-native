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
import { renderHook, act } from '@testing-library/react'
import { AppState, type AppStateStatus } from 'react-native'
import { useLockScreen } from '../useLockScreen'
import { STALL_LIMIT_MS } from '@hooks/useHasStalled'
import {
    usePinCode,
    useBiometrics,
    type BiometricUnlockOutcome,
} from '@perawallet/wallet-core-security'

vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: vi.fn(),
    useBiometrics: vi.fn(),
}))

const { mockPerformDuressWipe } = vi.hoisted(() => ({
    mockPerformDuressWipe: vi.fn(),
}))

const mockHaptics = vi.hoisted(() => ({ light: vi.fn() }))

const mockShowError = vi.hoisted(() => vi.fn())

vi.mock('@hooks/useErrorToast', () => ({
    useErrorToast: () => ({ showError: mockShowError }),
}))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

vi.mock('@modules/security/hooks/useDuressWipe', () => ({
    useDuressWipe: () => ({ performDuressWipe: mockPerformDuressWipe }),
}))

// Stubbed to keep `expo-sensors` (and its `__DEV__`-touching transitive deps
// from `expo-modules-core`) out of the import graph for unit tests. The
// hook's own behaviour is covered in
// `apps/mobile/src/modules/security/hooks/__tests__/useShakeToLockHandler.spec.ts`.
vi.mock('@modules/security/hooks/useShakeToLockHandler', () => ({
    useShakeToLockHandler: vi.fn(),
}))

describe('useLockScreen', () => {
    const mockVerifyPin = vi.fn()
    const mockResetFailedAttempts = vi.fn()
    const mockSetLockout = vi.fn()
    const mockRefreshLockout = vi.fn().mockResolvedValue(undefined)

    // The countdown reads the hook's resolver; a fake on `Date.now()` stands
    // in for the monotonic clock behind it.
    const pinCodeState = (lockoutEndTime: number | null) => ({
        verifyPin: mockVerifyPin,
        resetFailedAttempts: mockResetFailedAttempts,
        isLockedOut: lockoutEndTime !== null && lockoutEndTime > Date.now(),
        lockout:
            lockoutEndTime === null
                ? null
                : { lockoutEndTime, monotonicLockout: null },
        getRemainingLockoutSeconds: () =>
            lockoutEndTime === null
                ? 0
                : Math.max(0, Math.ceil((lockoutEndTime - Date.now()) / 1000)),
        refreshLockout: mockRefreshLockout,
        setLockout: mockSetLockout,
    })
    const mockUnlockWithBiometrics = vi.fn()
    const mockOnUnlock = vi.fn()

    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        mockUnlockWithBiometrics.mockResolvedValue({
            kind: 'failed',
            reason: 'unavailable',
        })
        ;(usePinCode as Mock).mockReturnValue(pinCodeState(null))
        ;(useBiometrics as Mock).mockReturnValue({
            unlockWithBiometrics: mockUnlockWithBiometrics,
        })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('should return initial state', () => {
        const { result } = renderHook(() =>
            useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
        )

        expect(result.current.hasError).toBe(false)
        expect(result.current.isLockedOut).toBe(false)
        expect(result.current.remainingSeconds).toBe(0)
        expect(result.current.isPinUnlockInProgress).toBe(false)
        expect(typeof result.current.handlePinComplete).toBe('function')
        expect(typeof result.current.handleErrorAnimationComplete).toBe(
            'function',
        )
    })

    it('stays on the PIN pad when biometrics are not available', async () => {
        renderHook(() =>
            useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
        )

        await act(async () => {
            await Promise.resolve()
        })

        expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
        expect(mockOnUnlock).not.toHaveBeenCalled()
        expect(mockSetLockout).not.toHaveBeenCalled()
    })

    it('does NOT attempt biometric auth when the user is locked out', async () => {
        // Simulate the user mounting the lock screen mid-lockout. The PIN
        // exponential backoff is meaningless if biometric auth still bypasses
        // it — so the effect must short-circuit on isLockedOut.
        const lockoutEndTime = Date.now() + 60_000
        ;(usePinCode as Mock).mockReturnValue(pinCodeState(lockoutEndTime))
        mockUnlockWithBiometrics.mockResolvedValue({ kind: 'ok' })

        renderHook(() =>
            useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
        )

        // Flush microtasks; if the effect was going to call biometrics it
        // would have queued the work by now.
        await act(async () => {
            await Promise.resolve()
        })

        expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()
        expect(mockOnUnlock).not.toHaveBeenCalled()
    })

    describe('when an unlock never settles', () => {
        const renderLocked = () =>
            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
        const advance = (ms: number) =>
            act(async () => {
                await vi.advanceTimersByTimeAsync(ms)
            })

        it('reports a stuck PIN check, and still unlocks if it finishes late', async () => {
            let settle: (value: { kind: 'ok' }) => void = () => {}
            mockVerifyPin.mockReturnValue(
                new Promise(resolve => {
                    settle = resolve
                }),
            )
            const { result } = renderLocked()
            act(() => {
                void result.current.handlePinComplete('123456')
            })

            await advance(STALL_LIMIT_MS - 1)
            expect(result.current.hasUnlockStalled).toBe(false)
            await advance(1)
            expect(result.current.hasUnlockStalled).toBe(true)
            expect(result.current.isPinUnlockInProgress).toBe(true)
            expect(mockOnUnlock).not.toHaveBeenCalled()

            settle({ kind: 'ok' })
            await advance(0)

            expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            expect(result.current.hasUnlockStalled).toBe(false)
        })

        it('reports a biometric unlock stuck after the ceremony passed', async () => {
            mockUnlockWithBiometrics.mockImplementation(
                (_prompt, options?: { onAuthenticated?: () => void }) => {
                    options?.onAuthenticated?.()
                    return new Promise(() => {})
                },
            )
            const { result } = renderLocked()
            await advance(0)

            await advance(STALL_LIMIT_MS)

            expect(result.current.hasUnlockStalled).toBe(true)
        })

        // A restart mid-wipe would interrupt it, and the prompt would tell an
        // onlooker that this unlock is not a normal one.
        it('never reports a stall during a duress wipe', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'duress' })
            mockPerformDuressWipe.mockReturnValue(new Promise(() => {}))
            const { result } = renderLocked()
            await act(async () => {
                void result.current.handlePinComplete('999999')
            })

            await advance(STALL_LIMIT_MS * 2)

            expect(result.current.isPinUnlockInProgress).toBe(true)
            expect(result.current.hasUnlockStalled).toBe(false)
        })
    })

    describe('unlockWithBiometrics outcome handling', () => {
        it('holds the pad between a passed fingerprint and the outcome', async () => {
            let settle: (outcome: { kind: string }) => void = () => undefined
            mockUnlockWithBiometrics.mockImplementation(
                (_prompt, options?: { onAuthenticated?: () => void }) => {
                    options?.onAuthenticated?.()
                    return new Promise(resolve => {
                        settle = resolve
                    })
                },
            )

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() =>
                expect(result.current.isBiometricUnlockInProgress).toBe(true),
            )
            await act(async () => settle({ kind: 'mismatch' }))

            expect(result.current.isBiometricUnlockInProgress).toBe(false)
            expect(mockOnUnlock).not.toHaveBeenCalled()
        })

        it('unlocks only when the token unwrap succeeds', async () => {
            mockUnlockWithBiometrics.mockResolvedValue({ kind: 'ok' })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() => expect(mockOnUnlock).toHaveBeenCalled())
        })

        it('plays the light haptic when a biometric unlock succeeds', async () => {
            mockUnlockWithBiometrics.mockResolvedValue({ kind: 'ok' })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() => expect(mockOnUnlock).toHaveBeenCalled())

            expect(mockHaptics.light).toHaveBeenCalledTimes(1)
        })

        it('plays no haptic when the unwrap reports a mismatch', async () => {
            mockUnlockWithBiometrics.mockResolvedValue({ kind: 'mismatch' })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() =>
                expect(mockUnlockWithBiometrics).toHaveBeenCalled(),
            )

            expect(mockHaptics.light).not.toHaveBeenCalled()
        })

        it('stays locked when the unwrap reports a mismatch', async () => {
            mockUnlockWithBiometrics.mockResolvedValue({ kind: 'mismatch' })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() =>
                expect(mockUnlockWithBiometrics).toHaveBeenCalled(),
            )
            expect(mockOnUnlock).not.toHaveBeenCalled()
        })

        it('stays locked and does not retry when the record reports a lockout', async () => {
            mockUnlockWithBiometrics.mockResolvedValue({
                kind: 'locked',
                lockout: {
                    lockoutEndTime: Date.now() + 30_000,
                    monotonicLockout: null,
                },
            })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() =>
                expect(mockUnlockWithBiometrics).toHaveBeenCalled(),
            )
            expect(mockOnUnlock).not.toHaveBeenCalled()
            expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
        })

        it('retries once on a system cancel, as before', async () => {
            mockUnlockWithBiometrics
                .mockResolvedValueOnce({
                    kind: 'failed',
                    reason: 'system-cancel',
                })
                .mockResolvedValueOnce({ kind: 'ok' })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() => expect(mockOnUnlock).toHaveBeenCalled())
        })

        it('feeds the record lockout into the pad when the unwrap reports locked', async () => {
            const lockout = {
                lockoutEndTime: Date.now() + 30_000,
                monotonicLockout: { bootId: 'boot-1', endElapsedMs: 31_000 },
            }
            mockUnlockWithBiometrics.mockResolvedValue({
                kind: 'locked',
                lockout,
            })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            await vi.waitFor(() =>
                expect(mockSetLockout).toHaveBeenCalledWith(lockout),
            )
            expect(mockOnUnlock).not.toHaveBeenCalled()
        })
    })

    it('gives the pad back when a passed fingerprint cannot be used', async () => {
        const error = new Error('keystore')
        mockUnlockWithBiometrics.mockImplementation(
            async (_prompt, options?: { onAuthenticated?: () => void }) => {
                options?.onAuthenticated?.()
                throw error
            },
        )

        const { result } = renderHook(() =>
            useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
        )
        await act(async () => {
            await Promise.resolve()
        })

        expect(mockShowError).toHaveBeenCalledWith(error)
        expect(result.current.isBiometricUnlockInProgress).toBe(false)
        expect(mockOnUnlock).not.toHaveBeenCalled()
    })

    describe('handlePinComplete', () => {
        it('should call onUnlock when PIN is valid', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'ok' })

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                await result.current.handlePinComplete('1234')
            })

            expect(mockVerifyPin).toHaveBeenCalledWith('1234')
            expect(mockOnUnlock).toHaveBeenCalled()
            expect(mockHaptics.light).not.toHaveBeenCalled()
        })

        it('keeps the unlock flag up through a duress wipe, then unlocks and clears it', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'duress' })
            let resolveWipe: (() => void) | undefined
            mockPerformDuressWipe.mockReturnValue(
                new Promise<void>(resolve => {
                    resolveWipe = resolve
                }),
            )

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                result.current.handlePinComplete('1234')
                // Let verifyPin resolve so the duress branch sets its state.
                await Promise.resolve()
                await Promise.resolve()
            })

            // Overlay should be up while the (slow) wipe runs; not yet unlocked.
            expect(result.current.isPinUnlockInProgress).toBe(true)
            expect(mockPerformDuressWipe).toHaveBeenCalledTimes(1)
            expect(mockOnUnlock).not.toHaveBeenCalled()

            await act(async () => {
                resolveWipe?.()
                // Flush the finally block (onUnlock + clear the overlay flag).
                await Promise.resolve()
                await Promise.resolve()
            })

            expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            expect(result.current.isPinUnlockInProgress).toBe(false)
        })

        it('unlocks and clears the unlock flag even if the wipe throws', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'duress' })
            mockPerformDuressWipe.mockRejectedValue(new Error('boom'))

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                // The wipe rejecting must not stop the finally block from
                // unlocking and clearing the overlay flag. handlePinComplete is
                // typed fire-and-forget; adopt its underlying promise to absorb
                // the rejection rather than leak an unhandled one.
                await Promise.resolve(
                    result.current.handlePinComplete('1234'),
                ).catch(() => {})
            })

            expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            expect(result.current.isPinUnlockInProgress).toBe(false)
            expect(mockShowError).not.toHaveBeenCalled()
        })

        it('clears the pad, shows the error and stays locked when the PIN cannot be checked', async () => {
            const error = new Error('keystore')
            mockVerifyPin.mockRejectedValue(error)

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                await result.current.handlePinComplete('1234')
            })

            expect(mockShowError).toHaveBeenCalledExactlyOnceWith(error)
            expect(result.current.hasError).toBe(true)
            expect(result.current.isPinUnlockInProgress).toBe(false)
            expect(mockOnUnlock).not.toHaveBeenCalled()
        })

        it('flags the unlock in progress while the PIN is verified', async () => {
            let resolveVerify: ((value: { kind: 'fail' }) => void) | undefined
            mockVerifyPin.mockReturnValue(
                new Promise(resolve => {
                    resolveVerify = resolve
                }),
            )

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            act(() => {
                void result.current.handlePinComplete('1234')
            })

            expect(result.current.isPinUnlockInProgress).toBe(true)

            await act(async () => {
                resolveVerify?.({ kind: 'fail' })
            })

            expect(result.current.isPinUnlockInProgress).toBe(false)
            expect(result.current.hasError).toBe(true)
        })

        it('surfaces the error and stays locked when the PIN is invalid', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'fail' })

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                await result.current.handlePinComplete('1234')
            })

            expect(result.current.hasError).toBe(true)
            expect(mockOnUnlock).not.toHaveBeenCalled()
        })
    })

    describe('handleErrorAnimationComplete', () => {
        it('should reset hasError to false', async () => {
            mockVerifyPin.mockResolvedValue({ kind: 'fail' })

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            await act(async () => {
                await result.current.handlePinComplete('1234')
            })

            expect(result.current.hasError).toBe(true)

            act(() => {
                result.current.handleErrorAnimationComplete()
            })

            expect(result.current.hasError).toBe(false)
        })
    })

    describe('lockout timer', () => {
        it('should calculate remaining seconds when locked out', () => {
            const lockoutEndTime = Date.now() + 60_000

            ;(usePinCode as Mock).mockReturnValue(pinCodeState(lockoutEndTime))

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            expect(result.current.isLockedOut).toBe(true)
            expect(result.current.remainingSeconds).toBe(60)
        })

        it('should update remaining seconds over time', () => {
            const lockoutEndTime = Date.now() + 60_000

            ;(usePinCode as Mock).mockReturnValue(pinCodeState(lockoutEndTime))

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            expect(result.current.remainingSeconds).toBe(60)

            act(() => {
                vi.advanceTimersByTime(1000)
            })

            expect(result.current.remainingSeconds).toBe(59)
        })

        it('reads the expiry back when a render sees it before a tick does', () => {
            ;(usePinCode as Mock).mockReturnValue({
                ...pinCodeState(Date.now() - 1000),
                isLockedOut: false,
            })

            renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            expect(mockRefreshLockout).toHaveBeenCalledTimes(1)
            expect(mockSetLockout).not.toHaveBeenCalled()
        })

        it('counts down on the hook resolver, not the wall clock', () => {
            ;(usePinCode as Mock).mockReturnValue({
                ...pinCodeState(Date.now() + 1000),
                getRemainingLockoutSeconds: () => 42,
            })

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )
            act(() => {
                vi.advanceTimersByTime(5000)
            })

            expect(result.current.remainingSeconds).toBe(42)
            expect(mockRefreshLockout).not.toHaveBeenCalled()
        })

        it('reads the expiry back from the record once, never clearing the lockout itself', () => {
            const lockoutEndTime = Date.now() + 1000

            ;(usePinCode as Mock).mockReturnValue(pinCodeState(lockoutEndTime))

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            act(() => {
                vi.advanceTimersByTime(1000)
            })

            act(() => {
                vi.advanceTimersByTime(3000)
            })

            expect(result.current.remainingSeconds).toBe(0)
            expect(mockRefreshLockout).toHaveBeenCalledTimes(1)
            expect(mockSetLockout).not.toHaveBeenCalled()
        })

        it('should reset remaining seconds when not locked out', () => {
            ;(usePinCode as Mock).mockReturnValue(pinCodeState(null))

            const { result } = renderHook(() =>
                useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
            )

            expect(result.current.remainingSeconds).toBe(0)
        })

        describe('biometric prompt on cold-start lock activation', () => {
            it('does not prompt biometrics while unlocked', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: false }),
                )

                await act(async () => {
                    await Promise.resolve()
                })

                expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it('prompts exactly once when the app mounts unlocked and then locks', async () => {
                // Cold start: AutoLockGuard mounts with isLocked=false, the
                // async checkPinEnabled() then flips it true. The old code
                // burned the attempt flag at mount and double-prompted on the
                // flip, cancelling the first prompt mid-flight.
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: false } },
                )

                await act(async () => {
                    await Promise.resolve()
                })

                rerender({ isLocked: true })
                await act(async () => {
                    await Promise.resolve()
                })

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockResetFailedAttempts).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it('honours a successful prompt even when collaborator identities change mid-flight', async () => {
                // A re-render that hands the hook fresh function identities
                // (store update, i18n change) must not cancel an in-flight
                // biometric prompt.
                let resolveAuth:
                    | ((result: BiometricUnlockOutcome) => void)
                    | undefined
                mockUnlockWithBiometrics.mockReturnValue(
                    new Promise<BiometricUnlockOutcome>(resolve => {
                        resolveAuth = resolve
                    }),
                )
                // Fresh wrapper identities on every render.
                ;(useBiometrics as Mock).mockImplementation(() => ({
                    unlockWithBiometrics: (
                        ...args: Parameters<typeof mockUnlockWithBiometrics>
                    ) => mockUnlockWithBiometrics(...args),
                }))

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: true } },
                )

                await act(async () => {
                    await Promise.resolve()
                })
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                // Identity churn while the OS prompt is up.
                rerender({ isLocked: true })

                await act(async () => {
                    resolveAuth?.({ kind: 'ok' })
                    await Promise.resolve()
                })

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })
        })

        describe('biometric prompt on repeated lock activations', () => {
            it('prompts biometrics again after unlock and re-lock', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: true } },
                )

                // First lock: biometrics should be called once
                await act(async () => {
                    await Promise.resolve()
                })
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                // Unlock
                rerender({ isLocked: false })

                // Second lock: biometrics should be called again
                rerender({ isLocked: true })
                await act(async () => {
                    await Promise.resolve()
                })
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(2)
            })

            it('does not prompt biometrics on re-lock if user is locked out', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                ;(usePinCode as Mock).mockReturnValue(
                    pinCodeState(Date.now() + 60_000),
                )

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: false } },
                )

                rerender({ isLocked: true })
                await act(async () => {
                    await Promise.resolve()
                })

                expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()
            })
        })

        describe('app-active gating and system-cancel retry', () => {
            // The global react-native mock is module-level state shared across
            // tests in this file: always restore currentState in afterEach.
            const setAppState = (state: AppStateStatus) => {
                ;(AppState as { currentState: AppStateStatus }).currentState =
                    state
            }

            const getActiveWaitHandler = () =>
                (AppState.addEventListener as Mock).mock.calls.at(-1)?.[1] as (
                    next: AppStateStatus,
                ) => void

            const emitAppState = (next: AppStateStatus) => {
                setAppState(next)
                for (const [, handler] of (AppState.addEventListener as Mock)
                    .mock.calls) {
                    handler(next)
                }
            }

            // Retry chains span several awaits per attempt; flush generously.
            const flushPrompt = async () => {
                await act(async () => {
                    for (let i = 0; i < 15; i++) {
                        await Promise.resolve()
                    }
                })
            }

            afterEach(() => {
                setAppState('active')
            })

            it('defers the cold-start prompt until the app becomes active', async () => {
                setAppState('inactive')
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()

                expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()

                setAppState('active')
                await act(async () => {
                    getActiveWaitHandler()('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockResetFailedAttempts).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it('removes the AppState listener when unlocked before the app activates', async () => {
                setAppState('inactive')
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: true } },
                )
                await flushPrompt()
                const subscription = (
                    AppState.addEventListener as Mock
                ).mock.results.at(-1)?.value as { remove: Mock }
                const staleHandler = getActiveWaitHandler()

                rerender({ isLocked: false })

                expect(subscription.remove).toHaveBeenCalled()

                setAppState('active')
                await act(async () => {
                    staleHandler('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it('does not prompt on activation if a lockout began while waiting', async () => {
                setAppState('inactive')
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: true } },
                )
                await flushPrompt()

                // Failed PIN attempts on the pad trip the lockout while the
                // prompt is still waiting for activation.
                ;(usePinCode as Mock).mockReturnValue(
                    pinCodeState(Date.now() + 60_000),
                )
                rerender({ isLocked: true })

                setAppState('active')
                await act(async () => {
                    getActiveWaitHandler()('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).not.toHaveBeenCalled()
            })

            it('retries after a system-cancel once the app becomes active, then unlocks', async () => {
                // The deeplink cold-start repro: RN already reports 'active'
                // when the first prompt fires, but the OS cancels it because
                // the app is still mid-launch.
                let resolveFirstAuth:
                    | ((result: BiometricUnlockOutcome) => void)
                    | undefined
                mockUnlockWithBiometrics
                    .mockReturnValueOnce(
                        new Promise<BiometricUnlockOutcome>(resolve => {
                            resolveFirstAuth = resolve
                        }),
                    )
                    .mockResolvedValueOnce({ kind: 'ok' })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                // The cancellation lands while the app is genuinely inactive.
                setAppState('inactive')
                await act(async () => {
                    resolveFirstAuth?.({
                        kind: 'failed',
                        reason: 'system-cancel',
                    })
                })
                await flushPrompt()
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                setAppState('active')
                await act(async () => {
                    getActiveWaitHandler()('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(2)
                expect(mockResetFailedAttempts).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it('retries immediately when the app is already active on a system-cancel', async () => {
                mockUnlockWithBiometrics
                    .mockResolvedValueOnce({
                        kind: 'failed',
                        reason: 'system-cancel',
                    })
                    .mockResolvedValueOnce({ kind: 'ok' })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(2)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it('stops retrying after the retry budget is spent', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'failed',
                    reason: 'system-cancel',
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()

                // Initial attempt + MAX_SYSTEM_CANCEL_RETRIES.
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(3)
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it.each([
                'user-cancel',
                'lockout',
                'failed',
                'unavailable',
                'unknown',
            ] as const)('never retries after a %s failure', async reason => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'failed',
                    reason,
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                await act(async () => {
                    emitAppState('inactive')
                    emitAppState('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it('never retries when the record reports a lockout', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'locked',
                    lockout: {
                        lockoutEndTime: Date.now() + 30_000,
                        monotonicLockout: null,
                    },
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                await act(async () => {
                    emitAppState('inactive')
                    emitAppState('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it('never retries when the unwrap reports a mismatch', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({ kind: 'mismatch' })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                await act(async () => {
                    emitAppState('inactive')
                    emitAppState('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).not.toHaveBeenCalled()
            })

            it('ignores AppState churn from a prompt that already succeeded', async () => {
                setAppState('inactive')
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'ok',
                })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                const handler = getActiveWaitHandler()

                setAppState('active')
                await act(async () => {
                    handler('active')
                })
                await flushPrompt()
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)

                // iOS drives inactive -> active around the prompt itself; the
                // stale listener must not re-prompt.
                await act(async () => {
                    handler('inactive')
                    handler('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it('asks again when the app returns from the background after a cancel', async () => {
                mockUnlockWithBiometrics
                    .mockResolvedValueOnce({
                        kind: 'failed',
                        reason: 'user-cancel',
                    })
                    .mockResolvedValueOnce({ kind: 'ok' })

                renderHook(() =>
                    useLockScreen({ onUnlock: mockOnUnlock, isLocked: true }),
                )
                await flushPrompt()
                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                await act(async () => {
                    emitAppState('background')
                    emitAppState('active')
                })
                await flushPrompt()

                expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(2)
                expect(mockOnUnlock).toHaveBeenCalledTimes(1)
            })

            it.each(['user-cancel', 'system-cancel'] as const)(
                'asks once on return when the app backgrounds mid-prompt and the OS reports %s',
                async reason => {
                    let resolveFirstAuth:
                        | ((result: BiometricUnlockOutcome) => void)
                        | undefined
                    mockUnlockWithBiometrics
                        .mockReturnValueOnce(
                            new Promise<BiometricUnlockOutcome>(resolve => {
                                resolveFirstAuth = resolve
                            }),
                        )
                        .mockResolvedValue({ kind: 'ok' })

                    renderHook(() =>
                        useLockScreen({
                            onUnlock: mockOnUnlock,
                            isLocked: true,
                        }),
                    )
                    await flushPrompt()

                    await act(async () => {
                        emitAppState('background')
                        resolveFirstAuth?.({ kind: 'failed', reason })
                    })
                    await flushPrompt()
                    expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(1)

                    await act(async () => {
                        emitAppState('active')
                    })
                    await flushPrompt()

                    expect(mockUnlockWithBiometrics).toHaveBeenCalledTimes(2)
                    expect(mockOnUnlock).toHaveBeenCalledTimes(1)
                },
            )

            it('stops watching the foreground once unlocked', async () => {
                mockUnlockWithBiometrics.mockResolvedValue({
                    kind: 'failed',
                    reason: 'user-cancel',
                })

                const { rerender } = renderHook(
                    ({ isLocked }: { isLocked: boolean }) =>
                        useLockScreen({ onUnlock: mockOnUnlock, isLocked }),
                    { initialProps: { isLocked: true } },
                )
                await flushPrompt()
                const subscription = (
                    AppState.addEventListener as Mock
                ).mock.results.at(0)?.value as { remove: Mock }

                rerender({ isLocked: false })

                expect(subscription.remove).toHaveBeenCalled()
            })
        })
    })
})
