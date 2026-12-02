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
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { usePinCode, useBiometrics } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useT } from '../../../i18n'

export type PinEntryMode = 'setup' | 'confirm' | 'verify' | 'change_old'

type UsePinEditViewParams = {
    mode: PinEntryMode
    onSuccess?: () => void
}

type UsePinEditViewResult = {
    /** The step on screen: `change_old` moves on to `setup`, then `confirm`. */
    mode: PinEntryMode
    title: string
    hasError: boolean
    isDisabled: boolean
    isBiometricUnlockInProgress: boolean
    handlePinComplete: (pin: string) => void
    clearError: () => void
}

const TITLE_KEY: Record<PinEntryMode, I18nKey> = {
    setup: i18nKey('security.pin.setup_title'),
    confirm: i18nKey('security.pin.confirm_title'),
    verify: i18nKey('security.pin.verify_title'),
    change_old: i18nKey('security.pin.change_old_title'),
}

const isVerifyMode = (mode: Nullable<PinEntryMode>): boolean =>
    mode === 'verify' || mode === 'change_old'

export const usePinEditView = ({
    mode,
    onSuccess,
}: UsePinEditViewParams): UsePinEditViewResult => {
    const t = useT()
    const { savePin, verifyPin, resetFailedAttempts, isLockedOut } =
        usePinCode()
    const { isEnabled: isBiometricsEnabled, unlockWithBiometrics } =
        useBiometrics()

    const [currentMode, setCurrentMode] = useState<PinEntryMode>(mode)
    // A ref, not state: the first entry never needs to render.
    const storedPinRef = useRef('')
    const [hasError, setHasError] = useState(false)
    const [isBiometricUnlockInProgress, setIsBiometricUnlockInProgress] =
        useState(false)

    const title = t(TITLE_KEY[currentMode])

    // Auto-prompt biometrics when entering a verification step; on
    // cancel/failure, the user falls back to PIN. Tracked per-mode so
    // re-entering verify after a cancelled prompt doesn't immediately re-fire,
    // but switching from change_old → setup → ... does.
    //
    // Gated on the store flag, not a fresh reconcile: unlockWithBiometrics runs
    // its own, so a second one here only doubles the wait on the shared Expo
    // queue.
    const lastPromptedModeRef = useRef<Nullable<PinEntryMode>>(null)

    // A transient reconcile can clear the flag and the sheet's own mount
    // reconcile set it again, so the effect re-runs on that first false→true
    // flip. Latched so a mid-prompt flicker can't run the cleanup and drop an
    // in-flight success.
    const [hasSeenBiometricsEnabled, setHasSeenBiometricsEnabled] =
        useState(isBiometricsEnabled)
    if (isBiometricsEnabled && !hasSeenBiometricsEnabled) {
        setHasSeenBiometricsEnabled(true)
    }

    // The prompt's collaborators are read through a ref so the effect depends
    // only on `currentMode` and the latch above. Otherwise an unrelated
    // re-render (e.g. the host bottom sheet finishing its open animation) —
    // which changes the inline `onSuccess` identity — would run the effect
    // cleanup mid-prompt, drop the in-flight biometric success, and force the
    // user onto the PIN pad after already passing biometrics.
    const promptRef = useRef({
        isBiometricsEnabled,
        unlockWithBiometrics,
        resetFailedAttempts,
        onSuccess,
        t,
    })
    promptRef.current = {
        isBiometricsEnabled,
        unlockWithBiometrics,
        resetFailedAttempts,
        onSuccess,
        t,
    }

    useEffect(() => {
        if (!isVerifyMode(currentMode)) {
            lastPromptedModeRef.current = null
            return
        }
        if (lastPromptedModeRef.current === currentMode) return
        if (!promptRef.current.isBiometricsEnabled) return
        lastPromptedModeRef.current = currentMode

        let cancelled = false
        void (async () => {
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
            if (outcome.kind !== 'ok') return
            void promptRef.current.resetFailedAttempts()
            setHasError(false)
            if (currentMode === 'verify') {
                promptRef.current.onSuccess?.()
            } else if (currentMode === 'change_old') {
                setCurrentMode('setup')
            }
        })().catch(error => {
            logger.error('Biometric PIN verification failed', { error })
        })
        return () => {
            cancelled = true
            setIsBiometricUnlockInProgress(false)
        }
    }, [currentMode, hasSeenBiometricsEnabled])

    const handlePinComplete = useCallback(
        async (pin: string) => {
            switch (currentMode) {
                case 'setup': {
                    storedPinRef.current = pin
                    setHasError(false)
                    setCurrentMode('confirm')
                    break
                }
                case 'confirm': {
                    const isMatch = pin === storedPinRef.current
                    storedPinRef.current = ''
                    // Either way the first entry is gone, so a retry chooses again.
                    if (!isMatch) {
                        setCurrentMode('setup')
                        setHasError(true)
                        break
                    }
                    try {
                        await savePin(pin)
                    } catch (error) {
                        setCurrentMode('setup')
                        throw error
                    }
                    setHasError(false)
                    onSuccess?.()
                    break
                }
                case 'change_old':
                case 'verify': {
                    const result = await verifyPin(pin)
                    if (result.kind === 'ok') {
                        setHasError(false)
                        if (currentMode === 'change_old') {
                            setCurrentMode('setup')
                        } else {
                            onSuccess?.()
                        }
                    } else {
                        setHasError(true)
                    }
                    break
                }
            }
        },
        [currentMode, savePin, verifyPin, onSuccess],
    )

    useEffect(
        () => () => {
            storedPinRef.current = ''
        },
        [],
    )

    const clearError = useCallback(() => {
        setHasError(false)
    }, [])

    return {
        mode: currentMode,
        title,
        hasError,
        isDisabled: isLockedOut || isBiometricUnlockInProgress,
        isBiometricUnlockInProgress,
        handlePinComplete: (pin: string) =>
            void handlePinComplete(pin).catch(error => {
                logger.error('PIN step failed', { error })
                setHasError(true)
            }),
        clearError,
    }
}
