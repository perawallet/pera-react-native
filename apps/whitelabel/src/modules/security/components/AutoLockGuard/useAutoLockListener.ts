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

import { useCallback, useEffect, useRef, useState } from 'react'
import { usePinCode, useSecurityStore } from '@perawallet/wallet-core-security'
import { useDeleteAllData } from '@hooks/useDeleteAllData'
import { AppState, Keyboard, type AppStateStatus } from 'react-native'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import {
    type AppStateValue,
    getAppStatePlatform,
    getAppStateTransition,
} from '@utils/app-state'

type UseAutoLockListenerResult = {
    isLocked: boolean
    isInitialized: boolean
    isWipeRecoveryRequired: boolean
    isChecking: boolean
    unlock: () => void
    handleResetData: () => void
    retryWipeRecovery: () => void
}

export const useAutoLockListener = (): UseAutoLockListenerResult => {
    const {
        checkAutoLock,
        startAutoLockTimer,
        clearAutoLockTimer,
        checkPinEnabled,
    } = usePinCode()
    const { deleteAllData, finishPendingWipe } = useDeleteAllData()
    const setAppLockActive = useSecurityStore(state => state.setAppLockActive)
    const isMountedRef = useRef(true)
    useEffect(() => {
        isMountedRef.current = true
        return () => {
            isMountedRef.current = false
        }
    }, [])

    const [isLocked, setIsLocked] = useState(false)
    const [isInitialized, setIsInitialized] = useState(false)
    const [isChecking, setIsChecking] = useState(true)
    const [isWipeRecoveryRequired, setIsWipeRecoveryRequired] = useState(false)

    // Mirror the guard overlay outward: work that must not run under the lock
    // (e.g. EVM call batches via `whenAppUnlocked`) waits on this flag. Sheets
    // are held by AutoLockGuard covering the sheet provider instead.
    const isGuardActive =
        isLocked || isChecking || !isInitialized || isWipeRecoveryRequired
    useEffect(() => {
        setAppLockActive(isGuardActive)
    }, [setAppLockActive, isGuardActive])
    // Never leave the flag stuck on if the guard unmounts — a stale `true`
    // would hold that work forever.
    useEffect(() => () => setAppLockActive(false), [setAppLockActive])
    // The app stays mounted under the lock overlay, so a focused field keeps
    // first-responder status and iOS brings its keyboard back over the PIN pad.
    useEffect(() => {
        if (isLocked) {
            Keyboard.dismiss()
        }
    }, [isLocked])
    const appState = useRef<AppStateValue>(AppState.currentState)
    const appStatePlatform = useRef(getAppStatePlatform()).current
    const isForegroundCheckInFlight = useRef(false)
    // A transition that arrives while a check is in flight must not be
    // dropped — it may be the real background hop that should raise the
    // overlay. Coalesce it into one re-run after the in-flight check settles.
    const hasPendingForegroundCheck = useRef(false)
    // Only `background` (not `inactive`) tells a real backgrounding apart from
    // banner/Face-ID noise on iOS; seed from currentState so a
    // cold mount already in background isn't missed.
    const hasEnteredRealBackgroundRef = useRef(
        AppState.currentState === 'background',
    )

    const recordBackground = useCallback(() => {
        startAutoLockTimer()
    }, [startAutoLockTimer])

    const recordForeground = useCallback(async (): Promise<void> => {
        if (isForegroundCheckInFlight.current) {
            hasPendingForegroundCheck.current = true
            return
        }

        isForegroundCheckInFlight.current = true
        try {
            do {
                hasPendingForegroundCheck.current = false
                // Only hide the app while deciding if it actually left
                // the foreground.
                const returnedFromBackground =
                    hasEnteredRealBackgroundRef.current
                hasEnteredRealBackgroundRef.current = false
                if (returnedFromBackground) {
                    setIsChecking(true)
                }
                try {
                    const expired = await checkAutoLock()
                    // One-way: only ever flip to locked. Never write
                    // `false` here — on iOS the biometric prompt briefly
                    // drives the app through inactive→active, and an
                    // `else` branch would unlock an already-locked app
                    // within milliseconds of showing the lock screen.
                    //
                    if (expired) {
                        setIsLocked(true)
                    }
                } catch (error) {
                    // No previousState/nextState here: a coalesced
                    // re-run has no single transition to attribute the
                    // failure to, and a stale value would misreport it.
                    logger.error('Auto-lock foreground check failed', {
                        source: 'AutoLockGuard.useAutoLockListener',
                        phase: 'foreground',
                        lockEnabled: isLocked,
                        error,
                    })
                    // Keep current lock state on errors.
                } finally {
                    setIsChecking(false)
                }
            } while (hasPendingForegroundCheck.current)
        } finally {
            isForegroundCheckInFlight.current = false
        }
    }, [checkAutoLock, isLocked])

    const unlock = useCallback(() => {
        setIsChecking(false)
        setIsLocked(false)
        clearAutoLockTimer()
    }, [clearAutoLockTimer])

    const handleResetData = useCallback(async () => {
        try {
            await deleteAllData()
        } catch (error) {
            // Staying locked would strand the user on a wallet with no PIN.
            logger.error('Lock-screen reset did not complete', { error })
        }
        setIsChecking(false)
        setIsLocked(false)
        clearAutoLockTimer()
    }, [deleteAllData, clearAutoLockTimer])

    // A wipe the process died in has already removed the PIN record, so the
    // check below would unlock straight onto whatever it had not deleted yet.
    // Finished here first, behind the overlay. Shared, so an effect re-run
    // while it is in flight cannot start a second wipe.
    const pendingWipeRef = useRef<Nullable<Promise<void>>>(null)

    const retryWipeRecovery = useCallback(() => {
        pendingWipeRef.current = null
        setIsInitialized(false)
        setIsChecking(true)
    }, [])

    useEffect(() => {
        if (!isInitialized) {
            setIsChecking(true)

            pendingWipeRef.current ??= finishPendingWipe()
            void pendingWipeRef.current
                .then(() => {
                    if (isMountedRef.current) setIsWipeRecoveryRequired(false)
                })
                .catch(error => {
                    if (isMountedRef.current) setIsWipeRecoveryRequired(true)
                    logger.error('Resuming an interrupted wipe failed', {
                        error,
                    })
                })
                .then(checkPinEnabled)
                .then(enabled => {
                    if (!isMountedRef.current) {
                        return
                    }

                    setIsLocked(enabled)
                })
                .catch(error => {
                    if (!isMountedRef.current) {
                        return
                    }

                    logger.error('Auto-lock initialization check failed', {
                        source: 'AutoLockGuard.useAutoLockListener',
                        phase: 'initialization',
                        lockEnabled: null,
                        error,
                    })
                    // Keep current lock state on errors.
                })
                .finally(() => {
                    if (!isMountedRef.current) {
                        return
                    }

                    setIsInitialized(true)
                    setIsChecking(false)
                })
        }
    }, [checkPinEnabled, isInitialized, finishPendingWipe])

    useEffect(() => {
        const handleAppStateChange = (nextAppState: AppStateStatus) => {
            const previousState = appState.current
            const { didLeaveForeground, didEnterForeground } =
                getAppStateTransition(
                    previousState,
                    nextAppState,
                    appStatePlatform,
                )

            if (nextAppState === 'background') {
                hasEnteredRealBackgroundRef.current = true
            }

            if (didLeaveForeground) {
                recordBackground()
            } else if (didEnterForeground) {
                void recordForeground()
            }

            appState.current = nextAppState
        }

        const subscription = AppState.addEventListener(
            'change',
            handleAppStateChange,
        )

        return () => {
            subscription.remove()
        }
    }, [appStatePlatform, recordBackground, recordForeground])

    return {
        isLocked,
        isInitialized,
        isWipeRecoveryRequired,
        isChecking: isChecking || !isInitialized,
        unlock,
        handleResetData: () => void handleResetData(),
        retryWipeRecovery,
    }
}
