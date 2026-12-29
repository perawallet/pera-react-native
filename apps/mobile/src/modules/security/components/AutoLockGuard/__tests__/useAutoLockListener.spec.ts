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
import { useAutoLockListener } from '../useAutoLockListener'
import { useBottomSheetStore } from '@modules/bottom-sheet'
import { usePinCode } from '@perawallet/wallet-core-security'
import {
    clearAccountsStore,
    readPendingWipe,
    retryWebViewDataClear,
    useDeleteAllData,
} from '@hooks/useDeleteAllData'
import { useWipeRecoveryStore } from '@hooks/useWipeRecoveryStore'
import { AppState, type AppStateStatus } from 'react-native'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'

const securityStoreState = vi.hoisted(() => ({
    lockRequestVersion: 0,
    setAppLockActive: vi.fn(),
    setLockCheckDue: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: vi.fn(),
    useSecurityStore: (
        selector: (state: {
            lockRequestVersion: number
            setAppLockActive: (active: boolean) => void
            setLockCheckDue: (isDue: boolean) => void
        }) => unknown,
    ) => selector(securityStoreState),
}))

vi.mock('@hooks/useDeleteAllData', () => ({
    useDeleteAllData: vi.fn(),
    clearAccountsStore: vi.fn(),
    readPendingWipe: vi.fn(() => null),
    retryWebViewDataClear: vi.fn(),
}))

const mockPerformDuressWipe = vi.hoisted(() => vi.fn())
vi.mock('@modules/security/hooks/useDuressWipe', () => ({
    useDuressWipe: () => ({ performDuressWipe: mockPerformDuressWipe }),
}))

const platformState = vi.hoisted(() => ({ OS: 'android' as 'android' | 'ios' }))
const appStateState = vi.hoisted(() => ({
    currentState: 'active' as string,
    addEventListener: vi.fn(() => ({
        remove: vi.fn(),
    })),
}))

const keyboardState = vi.hoisted(() => ({ dismiss: vi.fn() }))

vi.mock('react-native', () => ({
    AppState: appStateState,
    Keyboard: keyboardState,
    Platform: platformState,
}))

describe('useAutoLockListener', () => {
    const mockCheckAutoLock = vi.fn()
    const mockStartAutoLockTimer = vi.fn()
    const mockClearAutoLockTimer = vi.fn()
    const mockCheckPinEnabled = vi.fn()
    const mockWipeAllUserData = vi.fn()
    let appStateChangeHandler: Nullable<
        (nextAppState: AppStateStatus) => void
    > = null

    beforeEach(() => {
        useWipeRecoveryStore.setState(false)
        vi.clearAllMocks()
        platformState.OS = 'android'
        appStateState.currentState = 'active'
        appStateChangeHandler = null
        securityStoreState.lockRequestVersion = 0
        useBottomSheetStore.getState().resetState()
        mockCheckPinEnabled.mockResolvedValue(false)
        mockCheckAutoLock.mockResolvedValue(false)
        ;(readPendingWipe as Mock).mockReturnValue(null)
        ;(usePinCode as Mock).mockReturnValue({
            checkAutoLock: mockCheckAutoLock,
            startAutoLockTimer: mockStartAutoLockTimer,
            clearAutoLockTimer: mockClearAutoLockTimer,
            checkPinEnabled: mockCheckPinEnabled,
        })
        ;(useDeleteAllData as Mock).mockReturnValue({
            wipeAllUserData: mockWipeAllUserData,
        })
        ;(AppState.addEventListener as Mock).mockImplementation(
            (_event, handler: (nextAppState: AppStateStatus) => void) => {
                appStateChangeHandler = handler
                return { remove: vi.fn() }
            },
        )
    })

    const getAppStateChangeHandler = () =>
        (AppState.addEventListener as Mock).mock.calls.at(-1)?.[1] as (
            nextState: Maybe<string>,
        ) => void

    it('should return initial state', () => {
        const { result } = renderHook(() => useAutoLockListener())

        expect(result.current.isLocked).toBe(false)
        expect(result.current.isChecking).toBe(true)
        expect(typeof result.current.unlock).toBe('function')
        expect(typeof result.current.handleResetData).toBe('function')
    })

    describe('resuming a wipe the process died in', () => {
        it('finishes a pending wipe before the PIN check, keeping the overlay up until then', async () => {
            ;(readPendingWipe as Mock).mockReturnValue('delete-all')
            let finishWipe: () => void = () => {}
            mockWipeAllUserData.mockReturnValue(
                new Promise<void>(resolve => {
                    finishWipe = resolve
                }),
            )

            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(mockWipeAllUserData).toHaveBeenCalledTimes(1)
            expect(mockCheckPinEnabled).not.toHaveBeenCalled()
            expect(result.current.isChecking).toBe(true)

            await act(async () => finishWipe())

            expect(clearAccountsStore).toHaveBeenCalled()
            expect(mockCheckPinEnabled).toHaveBeenCalled()
            expect(result.current.isChecking).toBe(false)
        })

        it('keeps the guard active until a failed wipe is retried successfully', async () => {
            vi.mocked(readPendingWipe).mockReturnValue('delete-all')
            mockWipeAllUserData
                .mockRejectedValueOnce(new Error('keystore busy'))
                .mockImplementationOnce(async () => {
                    useWipeRecoveryStore.setState(false)
                })

            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(result.current.isChecking).toBe(false)
            expect(result.current.isWipeRecoveryRequired).toBe(true)

            await act(async () => result.current.retryWipeRecovery())

            expect(mockWipeAllUserData).toHaveBeenCalledTimes(2)
            expect(result.current.isWipeRecoveryRequired).toBe(false)
        })

        it('retries the in-app browser data in the background when no wipe is pending', async () => {
            vi.mocked(retryWebViewDataClear).mockReturnValue(
                new Promise(() => {}),
            )

            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(retryWebViewDataClear).toHaveBeenCalledTimes(1)
            expect(result.current.isChecking).toBe(false)
        })

        it('resumes a duress wipe into the decoy', async () => {
            ;(readPendingWipe as Mock).mockReturnValue('duress')
            mockPerformDuressWipe.mockResolvedValue(undefined)

            renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(mockPerformDuressWipe).toHaveBeenCalledTimes(1)
            expect(mockWipeAllUserData).not.toHaveBeenCalled()
        })

        it('never shows the recovery screen while resuming a duress wipe', async () => {
            ;(readPendingWipe as Mock).mockReturnValue('duress')
            useWipeRecoveryStore.setState(true)
            mockPerformDuressWipe.mockResolvedValue(undefined)

            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(result.current.isWipeRecoveryRequired).toBe(false)
            expect(result.current.isChecking).toBe(false)
        })

        it('runs no wipe when none is pending', async () => {
            renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(mockWipeAllUserData).not.toHaveBeenCalled()
            expect(mockPerformDuressWipe).not.toHaveBeenCalled()
        })

        it('locks a PIN-protected wallet even when the pending wipe cannot be read', async () => {
            vi.mocked(readPendingWipe).mockImplementationOnce(() => {
                throw new Error('storage unavailable')
            })
            mockCheckPinEnabled.mockResolvedValueOnce(true)

            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            expect(mockCheckPinEnabled).toHaveBeenCalledTimes(1)
            expect(clearAccountsStore).not.toHaveBeenCalled()
            expect(result.current.isLocked).toBe(true)
            expect(result.current.isWipeRecoveryRequired).toBe(true)
        })
    })

    it('should check PIN enabled on mount', async () => {
        renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(mockCheckPinEnabled).toHaveBeenCalled()
    })

    describe('mirroring the guard overlay into the security store', () => {
        const lastMirroredValue = () =>
            securityStoreState.setAppLockActive.mock.calls.at(-1)?.[0]

        it('reports active while checking, inactive once init resolves unlocked', async () => {
            const { result } = renderHook(() => useAutoLockListener())

            expect(lastMirroredValue()).toBe(true)

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)
            expect(lastMirroredValue()).toBe(false)
        })

        it('reports active while locked, inactive after unlock', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isLocked).toBe(true)
            expect(lastMirroredValue()).toBe(true)

            act(() => {
                result.current.unlock()
            })
            expect(lastMirroredValue()).toBe(false)
        })

        it('resets to inactive on unmount so signing never wedges', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)

            const { result, unmount } = renderHook(() => useAutoLockListener())
            await act(async () => {})
            expect(result.current.isLocked).toBe(true)

            unmount()

            expect(lastMirroredValue()).toBe(false)
        })
    })

    describe('telling that the lock is not decided yet', () => {
        const dueValues = () =>
            securityStoreState.setLockCheckDue.mock.calls.map(([due]) => due)

        const leaveAndReturn = async () => {
            let finishCheck: (expired: boolean) => void = () => {}
            mockCheckAutoLock.mockImplementation(
                () =>
                    new Promise<boolean>(resolve => {
                        finishCheck = resolve
                    }),
            )
            renderHook(() => useAutoLockListener())
            await act(async () => {})
            securityStoreState.setAppLockActive.mockClear()
            act(() => getAppStateChangeHandler()('background'))
            expect(dueValues()).toEqual([true])
            act(() => getAppStateChangeHandler()('active'))
            expect(dueValues()).toEqual([true])
            return (expired: boolean) => act(async () => finishCheck(expired))
        }

        it('lasts from leaving the app until the check has ended', async () => {
            const finishCheck = await leaveAndReturn()

            await finishCheck(false)

            expect(dueValues()).toEqual([true, false])
        })

        it('ends only after an expired lock was reported', async () => {
            const finishCheck = await leaveAndReturn()
            securityStoreState.setAppLockActive.mockClear()

            await finishCheck(true)

            const { setAppLockActive, setLockCheckDue } = securityStoreState
            expect(setAppLockActive.mock.calls[0]).toEqual([true])
            expect(setAppLockActive.mock.invocationCallOrder[0]).toBeLessThan(
                setLockCheckDue.mock.invocationCallOrder[1],
            )
        })

        it('goes on when the app left again during the check', async () => {
            const finishCheck = await leaveAndReturn()
            act(() => getAppStateChangeHandler()('background'))

            await finishCheck(false)

            expect(dueValues()).toEqual([true, true])
        })
    })

    // The bottom-sheet hold is what actually keeps sheets from painting under
    // the lock overlay — BottomSheetManager reads it directly, so
    // the guard must mirror its overlay state there too.
    describe('mirroring the guard overlay into the bottom-sheet hold', () => {
        const heldValue = () =>
            useBottomSheetStore.getState().isPresentationHeld

        it('holds while checking, releases once init resolves unlocked', async () => {
            const { result } = renderHook(() => useAutoLockListener())

            expect(heldValue()).toBe(true)

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)
            expect(heldValue()).toBe(false)
        })

        it('holds while locked, releases after unlock', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isLocked).toBe(true)
            expect(heldValue()).toBe(true)

            act(() => {
                result.current.unlock()
            })
            expect(heldValue()).toBe(false)
        })

        it('releases the hold on unmount so sheets never wedge', async () => {
            mockCheckPinEnabled.mockResolvedValue(true)

            const { result, unmount } = renderHook(() => useAutoLockListener())
            await act(async () => {})
            expect(result.current.isLocked).toBe(true)
            expect(heldValue()).toBe(true)

            unmount()

            expect(heldValue()).toBe(false)
        })
    })

    it('should stop checking when checkPinEnabled fails', async () => {
        mockCheckPinEnabled.mockRejectedValue(new Error('Secure storage error'))

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        expect(result.current.isLocked).toBe(false)
    })

    it('should set isLocked to true when PIN is enabled on initialization', async () => {
        mockCheckPinEnabled.mockResolvedValue(true)

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)
    })

    it('should set isLocked to false when PIN is disabled on initialization', async () => {
        mockCheckPinEnabled.mockResolvedValue(false)

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(false)
        expect(result.current.isChecking).toBe(false)
    })

    it('should not crash when initial PIN check fails', async () => {
        mockCheckPinEnabled.mockRejectedValueOnce(
            new Error('checkPinEnabled failed'),
        )

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        expect(result.current.isLocked).toBe(false)
    })

    it('should unlock and reset state when unlock is called', async () => {
        mockCheckPinEnabled.mockResolvedValue(true)

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)

        act(() => {
            result.current.unlock()
        })

        expect(result.current.isLocked).toBe(false)
        expect(result.current.isChecking).toBe(false)
        expect(mockClearAutoLockTimer).toHaveBeenCalledOnce()
    })

    it('starts the auto-lock timer when the app goes to the background', async () => {
        renderHook(() => useAutoLockListener())
        await act(async () => {})

        act(() => {
            appStateChangeHandler?.('background')
        })

        expect(mockStartAutoLockTimer).toHaveBeenCalledOnce()
    })

    it('should delete all data and reset state when handleResetData is called', async () => {
        mockWipeAllUserData.mockResolvedValue(undefined)
        mockCheckPinEnabled.mockResolvedValue(true)

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)

        await act(async () => {
            await result.current.handleResetData()
        })

        expect(mockWipeAllUserData).toHaveBeenCalled()
        expect(clearAccountsStore).toHaveBeenCalled()
        expect(result.current.isLocked).toBe(false)
        expect(result.current.isChecking).toBe(false)
        expect(mockClearAutoLockTimer).toHaveBeenCalledOnce()
    })

    it('still leaves the lock screen when the reset wipe reports a failure', async () => {
        mockWipeAllUserData.mockRejectedValue(new Error('keystore busy'))
        mockCheckPinEnabled.mockResolvedValue(true)

        const { result } = renderHook(() => useAutoLockListener())
        await act(async () => {})

        await act(async () => {
            result.current.handleResetData()
        })

        expect(clearAccountsStore).toHaveBeenCalled()
        expect(result.current.isLocked).toBe(false)
    })

    it('should register AppState listener on mount', () => {
        renderHook(() => useAutoLockListener())

        expect(AppState.addEventListener).toHaveBeenCalledWith(
            'change',
            expect.any(Function),
        )
    })

    it('should not unlock an already-locked app when foreground check returns false (cancel-FaceID race)', async () => {
        mockCheckPinEnabled.mockResolvedValue(true)
        mockCheckAutoLock.mockResolvedValue(false)

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)
        expect(result.current.isChecking).toBe(false)

        // Simulate the iOS biometric prompt round-trip: the prompt makes the
        // app go through inactive/background and back to active before the
        // user has authenticated. checkAutoLock will return false because no
        // real time has elapsed — but the app must remain locked.
        act(() => {
            appStateChangeHandler?.('background')
            appStateChangeHandler?.('active')
        })

        await act(async () => {})
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)

        expect(result.current.isLocked).toBe(true)
    })

    describe('dismissing the keyboard of the covered screen', () => {
        it('dismisses it when a foreground check finds the lock expired', async () => {
            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})
            expect(keyboardState.dismiss).not.toHaveBeenCalled()

            mockCheckAutoLock.mockResolvedValue(true)
            act(() => {
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('active')
            })
            await act(async () => {})

            expect(result.current.isLocked).toBe(true)
            expect(keyboardState.dismiss).toHaveBeenCalledTimes(1)
        })

        it('dismisses it when a lock request locks the app', async () => {
            const { result, rerender } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            mockCheckPinEnabled.mockResolvedValue(true)
            securityStoreState.lockRequestVersion = 1
            rerender()
            await act(async () => {})

            expect(result.current.isLocked).toBe(true)
            expect(keyboardState.dismiss).toHaveBeenCalledTimes(1)
        })

        it('leaves it open when the app returns before the lock expires', async () => {
            const { result } = renderHook(() => useAutoLockListener())
            await act(async () => {})

            act(() => {
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('active')
            })
            await act(async () => {})

            expect(result.current.isLocked).toBe(false)
            expect(keyboardState.dismiss).not.toHaveBeenCalled()
        })
    })

    it('should keep lock state and stop checking when foreground check fails', async () => {
        mockCheckPinEnabled.mockResolvedValue(true)
        mockCheckAutoLock.mockRejectedValue(new Error('Auto lock check failed'))

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)
        expect(result.current.isChecking).toBe(false)

        act(() => {
            appStateChangeHandler?.('background')
            appStateChangeHandler?.('active')
        })

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        expect(result.current.isLocked).toBe(true)
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)
    })

    it('should ignore inactive to active transition noise on Android', async () => {
        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        act(() => {
            appStateChangeHandler?.('inactive')
            appStateChangeHandler?.('active')
        })

        expect(mockCheckAutoLock).not.toHaveBeenCalled()

        act(() => {
            appStateChangeHandler?.('background')
            appStateChangeHandler?.('active')
        })

        await act(async () => {})
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)
    })

    it('coalesces a foreground check that arrives mid-check into one non-overlapping re-run', async () => {
        const resolvers: Array<(value: boolean) => void> = []
        mockCheckAutoLock.mockImplementation(
            () =>
                new Promise<boolean>(resolve => {
                    resolvers.push(resolve)
                }),
        )

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        act(() => {
            appStateChangeHandler?.('background')
            appStateChangeHandler?.('active')
            appStateChangeHandler?.('background')
            appStateChangeHandler?.('active')
        })

        // The second transition arrives while the first check is still
        // pending — it must be coalesced into a pending re-run, not dropped
        // and not run concurrently with the first.
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)

        act(() => {
            resolvers[0]?.(false)
        })

        // The coalesced re-run only starts once the first check settles.
        await act(async () => {})
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(2)
        expect(result.current.isChecking).toBe(true)

        act(() => {
            resolvers[1]?.(false)
        })

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)
    })

    it('should remove AppState listener on unmount', () => {
        const mockRemove = vi.fn()
        ;(AppState.addEventListener as Mock).mockReturnValue({
            remove: mockRemove,
        })

        const { unmount } = renderHook(() => useAutoLockListener())

        unmount()

        expect(mockRemove).toHaveBeenCalled()
    })

    it('should not crash when foreground auto-lock check fails', async () => {
        mockCheckAutoLock.mockRejectedValueOnce(
            new Error('checkAutoLock failed'),
        )
        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        const handleAppStateChange = getAppStateChangeHandler()

        act(() => {
            handleAppStateChange('background')
            handleAppStateChange('active')
        })

        await act(async () => {})
        expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)
        expect(result.current.isChecking).toBe(false)

        expect(result.current.isLocked).toBe(false)
    })

    it('should re-check and lock when a lock is requested and a PIN is enabled', async () => {
        mockCheckPinEnabled.mockResolvedValue(false)

        const { result, rerender } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)
        expect(result.current.isLocked).toBe(false)

        mockCheckPinEnabled.mockResolvedValue(true)
        securityStoreState.lockRequestVersion = 1
        rerender()

        await act(async () => {})
        expect(result.current.isLocked).toBe(true)
    })

    it('should not lock on a lock request when no PIN is enabled', async () => {
        mockCheckPinEnabled.mockResolvedValue(false)

        const { result, rerender } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        securityStoreState.lockRequestVersion = 1
        rerender()

        await act(async () => {})
        expect(mockCheckPinEnabled.mock.calls.length).toBeGreaterThan(1)
        expect(result.current.isLocked).toBe(false)
    })

    it('should ignore malformed app state transitions', async () => {
        renderHook(() => useAutoLockListener())
        const handleAppStateChange = getAppStateChangeHandler()

        act(() => {
            handleAppStateChange('unknown')
            handleAppStateChange(undefined)
            handleAppStateChange(null)
        })

        expect(mockCheckAutoLock).not.toHaveBeenCalled()
        expect(mockStartAutoLockTimer).not.toHaveBeenCalled()
        expect(mockClearAutoLockTimer).not.toHaveBeenCalled()
    })

    it('raises the checking overlay on the first foreground after a cold mount that started backgrounded', async () => {
        appStateState.currentState = 'background'
        let resolveCheck: (expired: boolean) => void = () => {}
        mockCheckAutoLock.mockImplementation(
            () =>
                new Promise<boolean>(resolve => {
                    resolveCheck = resolve
                }),
        )

        const { result } = renderHook(() => useAutoLockListener())

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)

        // A silent-push cold launch (or the route-tree remount) can mount the
        // guard while the app is already backgrounded — the first foreground
        // transition it observes is still a real background return.
        act(() => {
            appStateChangeHandler?.('active')
        })

        expect(result.current.isChecking).toBe(true)

        await act(async () => {
            resolveCheck(false)
        })

        await act(async () => {})
        expect(result.current.isChecking).toBe(false)
    })

    describe('on iOS', () => {
        beforeEach(() => {
            platformState.OS = 'ios'
        })

        it('re-checks the lock on inactive->active without hiding the app behind the checking overlay', async () => {
            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            // A notification banner or Face ID prompt drives inactive->active
            // without the app ever leaving the screen. Raising the checking
            // overlay there hides the whole app tree and tears down whatever
            // is mounted underneath.
            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            expect(result.current.isChecking).toBe(false)

            await act(async () => {})
            expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)

            expect(result.current.isChecking).toBe(false)
        })

        it('still locks from an inactive->active check when the timeout expired', async () => {
            mockCheckAutoLock.mockResolvedValue(true)

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            await act(async () => {})
            expect(result.current.isLocked).toBe(true)
        })

        it('raises the checking overlay when returning from a real background', async () => {
            let resolveCheck: (expired: boolean) => void = () => {}
            mockCheckAutoLock.mockImplementation(
                () =>
                    new Promise<boolean>(resolve => {
                        resolveCheck = resolve
                    }),
            )

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            // iOS leaves through inactive and returns through inactive, so the
            // background hop is the only thing that distinguishes a real
            // background from banner noise.
            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            expect(result.current.isChecking).toBe(true)

            await act(async () => {
                resolveCheck(false)
            })

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)
        })

        it('does not leave the overlay flag stuck after a real background, so a later banner stays hidden', async () => {
            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            expect(result.current.isChecking).toBe(false)
        })

        it('raises the overlay for a real background that arrives during an in-flight banner check', async () => {
            const resolvers: Array<(expired: boolean) => void> = []
            mockCheckAutoLock.mockImplementation(
                () =>
                    new Promise<boolean>(resolve => {
                        resolvers.push(resolve)
                    }),
            )

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            // A banner starts a check (no overlay, since it's not a real
            // background) while it is still pending.
            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })
            expect(mockCheckAutoLock).toHaveBeenCalledTimes(1)

            // A real background/return arrives while that banner check is
            // still in flight — it must not be dropped.
            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            await act(async () => {
                resolvers[0]?.(false)
            })

            await act(async () => {})
            expect(mockCheckAutoLock).toHaveBeenCalledTimes(2)
            expect(result.current.isChecking).toBe(true)

            await act(async () => {
                resolvers[1]?.(false)
            })

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)
        })

        it('does not flash the overlay on a banner following a coalesced real-background check', async () => {
            const resolvers: Array<(expired: boolean) => void> = []
            mockCheckAutoLock.mockImplementation(
                () =>
                    new Promise<boolean>(resolve => {
                        resolvers.push(resolve)
                    }),
            )

            const { result } = renderHook(() => useAutoLockListener())

            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('background')
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            await act(async () => {
                resolvers[0]?.(false)
            })
            await act(async () => {})
            expect(mockCheckAutoLock).toHaveBeenCalledTimes(2)

            await act(async () => {
                resolvers[1]?.(false)
            })
            await act(async () => {})
            expect(result.current.isChecking).toBe(false)

            // A later, unrelated banner must not see a stale flag from the
            // earlier real background.
            act(() => {
                appStateChangeHandler?.('inactive')
                appStateChangeHandler?.('active')
            })

            expect(result.current.isChecking).toBe(false)
        })
    })
})
