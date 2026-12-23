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

import { useState, useCallback, useEffect, useRef } from 'react'
import { AppState, type NativeEventSubscription } from 'react-native'
import { usePinCode, useBiometrics } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useErrorToast } from '@hooks/useErrorToast'
import { useHaptics } from '@hooks/useHaptics'
import { useHasStalled } from '@hooks/useHasStalled'
import { useLanguage } from '@hooks/useLanguage'
import { useDuressWipe } from '@modules/security/hooks/useDuressWipe'
import { useShakeToLockHandler } from '@modules/security/hooks/useShakeToLockHandler'

const MAX_SYSTEM_CANCEL_RETRIES = 2

type UseLockScreenParams = {
    onUnlock: () => void
    isLocked: boolean
}

type UseLockScreenResult = {
    hasError: boolean
    isLockedOut: boolean
    remainingSeconds: number
    isPinUnlockInProgress: boolean
    isBiometricUnlockInProgress: boolean
    /** The unlock has not settled within the limit; it may still finish. */
    hasUnlockStalled: boolean
    handlePinComplete: (pin: string) => Promise<void>
    handleErrorAnimationComplete: () => void
}

export const useLockScreen = ({
    onUnlock,
    isLocked,
}: UseLockScreenParams): UseLockScreenResult => {
    const { t } = useLanguage()
    const {
        verifyPin,
        resetFailedAttempts,
        isLockedOut,
        lockout,
        getRemainingLockoutSeconds,
        refreshLockout,
        setLockout,
    } = usePinCode()
    const { unlockWithBiometrics } = useBiometrics()
    const { performDuressWipe } = useDuressWipe()
    const haptics = useHaptics()
    const { showError } = useErrorToast()

    const [hasError, setHasError] = useState(false)
    const [remainingSeconds, setRemainingSeconds] = useState(0)
    const [isPinUnlockInProgress, setIsPinUnlockInProgress] = useState(false)
    const [isPinCheckPending, setIsPinCheckPending] = useState(false)
    const [isBiometricUnlockInProgress, setIsBiometricUnlockInProgress] =
        useState(false)
    // Tracks the PIN check alone: the duress wipe also holds the overlay, and
    // a restart offered during it would interrupt the wipe and give it away.
    const hasUnlockStalled = useHasStalled(
        isPinCheckPending || isBiometricUnlockInProgress,
    )

    useEffect(() => {
        // Expiry is read back from the PIN record rather than written from
        // here: a timer that cleared the record would let a clock change end
        // the lockout.
        const readExpiryBack = () => {
            refreshLockout().catch(error => {
                logger.warn('Re-reading the expired PIN lockout failed', {
                    error,
                })
            })
        }

        if (!isLockedOut || !lockout) {
            setRemainingSeconds(0)
            // A render can see the expiry before a tick does, e.g. on return
            // from the background with timers suspended.
            if (lockout) readExpiryBack()
            return
        }

        let hasRefreshed = false
        const updateRemaining = () => {
            const remaining = getRemainingLockoutSeconds()
            setRemainingSeconds(remaining)
            if (remaining === 0 && !hasRefreshed) {
                hasRefreshed = true
                readExpiryBack()
            }
        }

        updateRemaining()
        const interval = setInterval(updateRemaining, 1000)

        return () => clearInterval(interval)
    }, [lockout, isLockedOut, getRemainingLockoutSeconds, refreshLockout])

    // Biometrics must NOT bypass the PIN lockout: a lock activation mid-lockout
    // consumes its (skipped) prompt, and the user still enters their PIN
    // explicitly once the lockout expires.
    //
    // Collaborators are read through a ref so the effect depends only on
    // `isLocked`. Keying on their identities instead fired once at mount
    // (burning the attempt while still unlocked) and again when the async
    // checkPinEnabled flipped `isLocked`, cancelling the in-flight OS prompt and
    // stranding the user on the PIN pad.
    const hasPromptedForLockRef = useRef(false)
    const promptRef = useRef({
        unlockWithBiometrics,
        resetFailedAttempts,
        setLockout,
        onUnlock,
        t,
        isLockedOut,
        haptics,
        showError,
    })
    promptRef.current = {
        unlockWithBiometrics,
        resetFailedAttempts,
        setLockout,
        onUnlock,
        t,
        isLockedOut,
        haptics,
        showError,
    }

    useEffect(() => {
        if (!isLocked) {
            // Re-arm for the next lock activation; never prompt while
            // unlocked.
            hasPromptedForLockRef.current = false
            return
        }
        if (hasPromptedForLockRef.current) return
        hasPromptedForLockRef.current = true
        if (promptRef.current.isLockedOut) return

        let cancelled = false
        let subscription: Nullable<NativeEventSubscription> = null
        let isPromptPending = false
        let hasLeftForeground = false

        // Resolves on the next 'active'; abandoned on cleanup (never resolves).
        const waitForNextActive = () =>
            new Promise<void>(resolve => {
                subscription = AppState.addEventListener('change', next => {
                    if (next !== 'active') return
                    subscription?.remove()
                    subscription = null
                    resolve()
                })
            })

        const attemptPrompt = async (retriesLeft: number): Promise<void> => {
            // Deeplink cold start: the OS cancels a prompt requested before
            // the app is actually active, so hold it until then.
            if (AppState.currentState !== 'active') {
                await waitForNextActive()
                if (cancelled) return
            }
            // Lockout can begin while waiting (failed PIN attempts on the pad).
            if (promptRef.current.isLockedOut) return
            hasLeftForeground = false
            const outcome = await promptRef.current.unlockWithBiometrics(
                {
                    title: promptRef.current.t(
                        'security.biometric.unlock_prompt_title',
                    ),
                    cancelLabel: promptRef.current.t(
                        'security.biometric.cancel_label',
                    ),
                },
                {
                    onAuthenticated: () => {
                        if (!cancelled) setIsBiometricUnlockInProgress(true)
                    },
                },
            )
            if (cancelled) return
            setIsBiometricUnlockInProgress(false)
            if (outcome.kind === 'ok') {
                void promptRef.current.resetFailedAttempts()
                // Biometric only: the PIN path stays silent so a duress unlock
                // is indistinguishable from a real one to an onlooker.
                promptRef.current.haptics.light()
                promptRef.current.onUnlock()
                return
            }
            // The hook read the lockout from the record because the store is
            // not hydrated yet on a cold start; feed it back so the pad counts
            // down instead of silently refusing input.
            if (outcome.kind === 'locked') {
                promptRef.current.setLockout(outcome.lockout)
                return
            }
            // A dead blob terminates here too: re-prompting would burn
            // another ceremony on it.
            if (outcome.kind !== 'failed') return
            // Only OS-initiated cancellation retries in place; anything else
            // stays on the PIN pad until the app returns from the background.
            if (outcome.reason !== 'system-cancel' || retriesLeft === 0) return
            return attemptPrompt(retriesLeft - 1)
        }

        const runPrompt = async () => {
            isPromptPending = true
            try {
                await attemptPrompt(MAX_SYSTEM_CANCEL_RETRIES)
            } catch (error) {
                if (cancelled) return
                setIsBiometricUnlockInProgress(false)
                promptRef.current.showError(error)
            } finally {
                isPromptPending = false
            }
        }

        // Android rejects a device lock or HOME mid-prompt with the same code as
        // a dismissal, so the rejection cannot say whether to ask again; leaving
        // the foreground can. Only 'background' counts: the iOS Face ID sheet
        // itself drives the app through 'inactive'.
        const foregroundSubscription = AppState.addEventListener(
            'change',
            next => {
                if (next === 'background') {
                    hasLeftForeground = true
                    return
                }
                if (next !== 'active' || !hasLeftForeground || isPromptPending)
                    return
                void runPrompt()
            },
        )

        void runPrompt()

        return () => {
            cancelled = true
            setIsBiometricUnlockInProgress(false)
            subscription?.remove()
            subscription = null
            foregroundSubscription.remove()
        }
    }, [isLocked])

    //register shake-to-lock listener; see useShakeToLockHandler for details
    useShakeToLockHandler()

    const handlePinComplete = useCallback(
        async (pin: string) => {
            // Verifying hashes the PIN against both slots and reads the record,
            // which takes seconds on a slow keystore; the pad must not look idle.
            setIsPinUnlockInProgress(true)
            setIsPinCheckPending(true)
            try {
                // Around the check alone: an error out of the wipe below must
                // not reach the screen.
                const result = await verifyPin(pin)
                    .catch((error: unknown) => {
                        showError(error)
                        return { kind: 'fail' as const }
                    })
                    .finally(() => setIsPinCheckPending(false))
                if (result.kind === 'ok') {
                    onUnlock()
                    return
                }
                if (result.kind === 'duress') {
                    // Silent on this branch: no haptic, no error, no toast
                    // useDuressWipe wipes data, provisions a decoy account, and
                    // leaves us with a fresh "empty wallet" state. On any
                    // internal failure, the wipe path still drops to onboarding.
                    //
                    // The wipe is slow; the overlay stays up so it reads as a
                    // normal (if sluggish) unlock rather than a frozen app.
                    try {
                        await performDuressWipe()
                    } finally {
                        onUnlock()
                    }
                    return
                }
                setHasError(true)
            } finally {
                setIsPinUnlockInProgress(false)
            }
        },
        [verifyPin, onUnlock, performDuressWipe, showError],
    )

    const handleErrorAnimationComplete = useCallback(() => {
        setHasError(false)
    }, [])

    return {
        hasError,
        isLockedOut,
        remainingSeconds,
        isPinUnlockInProgress,
        isBiometricUnlockInProgress,
        hasUnlockStalled,
        handlePinComplete,
        handleErrorAnimationComplete,
    }
}
