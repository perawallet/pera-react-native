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

import { useCallback, useEffect, useState } from 'react'
import { usePinCode, useBiometrics } from '@perawallet/wallet-core-security'
import { PinEditContent, type PinEntryMode } from '@modules/security'
import { useBottomSheet } from '@modules/bottom-sheet'
import { usePreferences } from '@perawallet/wallet-core-settings'
import {
    RemoteConfigKeys,
    useRemoteConfig,
} from '@perawallet/wallet-core-remote-config'
import { UserPreferences } from '@constants/user-preferences'
import { useErrorToast } from '@hooks/useErrorToast'
import { useToast } from '@hooks/useToast'
import { useLanguage } from '@hooks/useLanguage'
import { routeCapabilities } from '@routes/capabilities'
import type { Nullable } from '@perawallet/wallet-core-shared'

type UseSettingsSecurityScreenResult = {
    isPinFeatureEnabled: boolean
    isPinEnabled: boolean
    isBiometricEnabled: boolean
    isBiometricsAvailable: boolean
    isAdvancedSecurityEnabled: boolean
    isRekeySupportEnabled: boolean
    isAssetFreezeSupportEnabled: boolean
    isShakeToLockFeatureEnabled: boolean
    isShakeToLockEnabled: boolean
    isDuressPinFeatureEnabled: boolean
    isDuressPinEnabled: boolean
    canToggleDuressPin: boolean
    handlePinToggle: (value: boolean) => Promise<void>
    handleBiometricToggle: (value: boolean) => Promise<boolean>
    handleChangePinPress: () => Promise<void>
    handleRekeyToggle: (value: boolean) => void
    handleAssetFreezeToggle: (value: boolean) => void
    handleShakeToLockToggle: (value: boolean) => void
    handleDuressPinToggle: (value: boolean) => Promise<void>
}

export const useSettingsSecurityScreen =
    (): UseSettingsSecurityScreenResult => {
        const {
            checkPinEnabled,
            savePin,
            saveDuressPin,
            checkDuressPinEnabled,
        } = usePinCode()
        const { setPreference, getPreference } = usePreferences()
        const { errorToast } = useToast()
        const { showError } = useErrorToast()
        const { t } = useLanguage()
        const {
            isEnabled: isBiometricEnabled,
            isAvailable: isBiometricsAvailable,
            enableBiometrics,
            disableBiometrics,
        } = useBiometrics()
        const { request: requestBottomSheet } = useBottomSheet()
        const remoteConfig = useRemoteConfig()
        const isPinFeatureEnabled = routeCapabilities.pin
        const isShakeToLockFeatureEnabled =
            isPinFeatureEnabled &&
            remoteConfig.getBooleanValue(
                RemoteConfigKeys.enable_motion_lock,
                false,
            )
        const isDuressPinFeatureEnabled =
            isPinFeatureEnabled &&
            remoteConfig.getBooleanValue(
                RemoteConfigKeys.enable_duress_pin,
                false,
            )

        const [isPinEnabled, setIsPinEnabled] = useState(false)
        // Null until the record is read, so "not read" never offers a setup.
        const [duressPinState, setDuressPinState] =
            useState<Nullable<boolean>>(null)

        const refreshPinState = useCallback(() => {
            void checkPinEnabled().then(setIsPinEnabled)
            void checkDuressPinEnabled().then(setDuressPinState, () =>
                setDuressPinState(null),
            )
        }, [checkPinEnabled, checkDuressPinEnabled])

        useEffect(() => {
            refreshPinState()
        }, [refreshPinState])

        const openPinSheet = useCallback(
            async (
                mode: PinEntryMode,
                options?: {
                    onPinConfirmed?: (pin: string) => Promise<void>
                },
            ): Promise<boolean> => {
                const result = await requestBottomSheet<boolean>({
                    contents: (
                        <PinEditContent
                            mode={mode}
                            testID='settings_security_pin_edit_view'
                            onPinConfirmed={options?.onPinConfirmed}
                        />
                    ),
                    options: {
                        size: 'full',
                        enablePanDownToClose: false,
                        enableCloseOnBackdropPress: false,
                        // gorhom's BottomSheetView is top-anchored and
                        // content-sized, so the PIN layout can't flex-fill
                        // the sheet; use the plain flex container instead.
                        autoCreateContainer: false,
                    },
                })
                return result === true
            },
            [requestBottomSheet],
        )

        const onPinFlowSuccess = useCallback(
            async (mode: PinEntryMode) => {
                if (mode === 'verify') {
                    try {
                        await savePin(null)
                    } catch (error) {
                        showError(error)
                        refreshPinState()
                        return
                    }
                }
                setPreference(UserPreferences._securityPinSetupPrompt, true)
                refreshPinState()
            },
            [savePin, refreshPinState, setPreference, showError],
        )

        const handlePinToggle = useCallback(
            async (value: boolean) => {
                // The switch reads off until its own check lands, and setup
                // asks for no current PIN.
                if (value && (await checkPinEnabled())) {
                    refreshPinState()
                    return
                }
                const mode: PinEntryMode = value ? 'setup' : 'verify'
                const success = await openPinSheet(mode)
                if (success) {
                    await onPinFlowSuccess(mode)
                }
            },
            [checkPinEnabled, refreshPinState, openPinSheet, onPinFlowSuccess],
        )

        const handleBiometricToggle = useCallback(
            async (value: boolean): Promise<boolean> => {
                if (value) {
                    // Every PIN sheet takes a biometric pass once this is on,
                    // so whoever turns it on has to prove the PIN first.
                    const verified = await openPinSheet('verify')
                    if (!verified) return false

                    const result = await enableBiometrics({
                        title: t('security.biometric.enable_prompt_title'),
                        cancelLabel: t('security.biometric.cancel_label'),
                    })

                    if (!result.ok) {
                        // Targeted guidance per failure: a weak (class-2)
                        // biometric can't be bound (enroll a fingerprint); an
                        // 'unconfirmed' level is a temporary lockout the user
                        // clears with the device passcode; everything else is the
                        // generic "couldn't authenticate" error.
                        const { reason } = result
                        const biometricFailureToastOf = () => {
                            switch (reason) {
                                case 'weak-biometric': {
                                    return {
                                        title: t(
                                            'settings.security.biometric_weak_title',
                                        ),
                                        body: t(
                                            'settings.security.biometric_weak_message',
                                        ),
                                    }
                                }
                                case 'unconfirmed': {
                                    return {
                                        title: t(
                                            'settings.security.biometric_unconfirmed_title',
                                        ),
                                        body: t(
                                            'settings.security.biometric_unconfirmed_message',
                                        ),
                                    }
                                }
                                default: {
                                    return {
                                        title: t(
                                            'settings.security.biometric_error_title',
                                        ),
                                        body: t(
                                            'settings.security.biometric_error_message',
                                        ),
                                    }
                                }
                            }
                        }
                        const toast = biometricFailureToastOf()
                        errorToast(toast.title, toast.body)
                    }
                    return result.ok
                } else {
                    await disableBiometrics()
                    return true
                }
            },
            [openPinSheet, enableBiometrics, disableBiometrics, errorToast, t],
        )

        const handleChangePinPress = useCallback(async () => {
            const success = await openPinSheet('change_old')
            if (success) {
                await onPinFlowSuccess('change_old')
            }
        }, [openPinSheet, onPinFlowSuccess])

        const isRekeySupportEnabled = !!getPreference(
            UserPreferences.rekeySupportEnabled,
        )
        const isAssetFreezeSupportEnabled = !!getPreference(
            UserPreferences.assetFreezeSupportEnabled,
        )

        const handleRekeyToggle = useCallback(
            (value: boolean) => {
                setPreference(UserPreferences.rekeySupportEnabled, value)
            },
            [setPreference],
        )

        const handleAssetFreezeToggle = useCallback(
            (value: boolean) => {
                setPreference(UserPreferences.assetFreezeSupportEnabled, value)
            },
            [setPreference],
        )

        const isShakeToLockEnabled = !!getPreference(
            UserPreferences.shakeToLockEnabled,
        )

        const handleShakeToLockToggle = useCallback(
            (value: boolean) => {
                setPreference(UserPreferences.shakeToLockEnabled, value)
            },
            [setPreference],
        )

        const handleDuressPinConfirmed = useCallback(
            async (pin: string): Promise<void> => {
                // The keystore record is the only source of truth for whether
                // a duress PIN exists (read via checkDuressPinEnabled); don't
                // mirror it into a plaintext MMKV flag.
                await saveDuressPin(pin)
                setDuressPinState(true)
            },
            [saveDuressPin],
        )

        const handleDuressPinToggle = useCallback(
            async (value: boolean) => {
                if (value) {
                    const success = await openPinSheet('setup', {
                        onPinConfirmed: handleDuressPinConfirmed,
                    })
                    if (!success) {
                        // User cancelled the setup sheet — revert any
                        // optimistic UI; nothing was written so just refresh.
                        refreshPinState()
                    }
                    return
                }
                // Disabling: gate on the regular PIN so an unlocked-app
                // attacker can't quietly remove the safety net.
                const verified = await openPinSheet('verify')
                if (!verified) {
                    refreshPinState()
                    return
                }
                try {
                    await saveDuressPin(null)
                    setDuressPinState(false)
                } catch (error) {
                    showError(error)
                    refreshPinState()
                }
            },
            [
                openPinSheet,
                handleDuressPinConfirmed,
                saveDuressPin,
                refreshPinState,
                showError,
            ],
        )

        const isAdvancedSecurityEnabled =
            isRekeySupportEnabled ||
            isAssetFreezeSupportEnabled ||
            isShakeToLockFeatureEnabled ||
            isDuressPinFeatureEnabled

        return {
            isPinFeatureEnabled,
            isPinEnabled,
            isBiometricEnabled,
            isBiometricsAvailable,
            isAdvancedSecurityEnabled,
            isRekeySupportEnabled,
            isAssetFreezeSupportEnabled,
            isShakeToLockFeatureEnabled,
            isShakeToLockEnabled,
            isDuressPinFeatureEnabled,
            isDuressPinEnabled: duressPinState === true,
            canToggleDuressPin: isPinEnabled && duressPinState !== null,
            handlePinToggle,
            handleBiometricToggle,
            handleChangePinPress,
            handleRekeyToggle,
            handleAssetFreezeToggle,
            handleShakeToLockToggle,
            handleDuressPinToggle,
        }
    }
