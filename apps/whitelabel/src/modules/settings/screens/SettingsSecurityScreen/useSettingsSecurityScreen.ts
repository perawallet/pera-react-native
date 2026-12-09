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

import { useCallback, useRef, useState } from 'react'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    useBiometrics,
    type EnableBiometricsResult,
} from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { useRequirePinVerification } from '@modules/security'
import { useT } from '../../../../i18n'

type EnableFailureReason = Extract<
    EnableBiometricsResult,
    { ok: false }
>['reason']

// A declined prompt is the user's own answer, so it needs no explanation.
const FAILURE_COPY: Record<EnableFailureReason, Nullable<I18nKey>> = {
    declined: null,
    'weak-biometric': i18nKey('settings.security.biometrics_weak'),
    unconfirmed: i18nKey('settings.security.biometrics_unconfirmed'),
    unavailable: i18nKey('settings.security.biometrics_error'),
    error: i18nKey('settings.security.biometrics_error'),
}

type UseSettingsSecurityScreenResult = {
    isBiometricsEnabled: boolean
    isTogglingBiometrics: boolean
    biometricsError: Nullable<I18nKey>
    toggleBiometrics: () => Promise<void>
    isChangingPasscode: boolean
    hasChangedPasscode: boolean
    startChangePasscode: () => void
    finishChangePasscode: () => void
    cancelChangePasscode: () => void
}

export const useSettingsSecurityScreen =
    (): UseSettingsSecurityScreenResult => {
        const t = useT()
        const requirePinVerification = useRequirePinVerification()
        const {
            isEnabled: isBiometricsEnabled,
            enableBiometrics,
            disableBiometrics,
        } = useBiometrics()
        const [isTogglingBiometrics, setIsTogglingBiometrics] = useState(false)
        const [biometricsError, setBiometricsError] =
            useState<Nullable<I18nKey>>(null)
        const [isChangingPasscode, setIsChangingPasscode] = useState(false)
        const [hasChangedPasscode, setHasChangedPasscode] = useState(false)
        const isTogglingRef = useRef(false)

        const turnOn = useCallback(async () => {
            // Every PIN prompt takes a biometric pass once this is on, so
            // whoever turns it on proves the PIN first.
            if (!(await requirePinVerification())) return
            const result = await enableBiometrics({
                title: t('security.biometric.enable_prompt_title'),
                cancelLabel: t('security.biometric.cancel_label'),
            }).catch((error: unknown): EnableBiometricsResult => {
                logger.error('Enabling biometrics failed', { error })
                return { ok: false, reason: 'error' }
            })
            if (!result.ok) {
                logger.info('Biometrics not enabled', { reason: result.reason })
                setBiometricsError(FAILURE_COPY[result.reason])
            }
        }, [requirePinVerification, enableBiometrics, t])

        const toggleBiometrics = useCallback(async () => {
            if (isTogglingRef.current) return
            isTogglingRef.current = true
            setIsTogglingBiometrics(true)
            setBiometricsError(null)
            try {
                if (isBiometricsEnabled) await disableBiometrics()
                else await turnOn()
            } catch (error) {
                logger.error('Changing biometrics failed', { error })
            } finally {
                isTogglingRef.current = false
                setIsTogglingBiometrics(false)
            }
        }, [isBiometricsEnabled, disableBiometrics, turnOn])

        const startChangePasscode = useCallback(() => {
            setHasChangedPasscode(false)
            setIsChangingPasscode(true)
        }, [])

        const finishChangePasscode = useCallback(() => {
            setIsChangingPasscode(false)
            setHasChangedPasscode(true)
        }, [])

        const cancelChangePasscode = useCallback(() => {
            setIsChangingPasscode(false)
        }, [])

        return {
            isBiometricsEnabled,
            isTogglingBiometrics,
            biometricsError,
            toggleBiometrics,
            isChangingPasscode,
            hasChangedPasscode,
            startChangePasscode,
            finishChangePasscode,
            cancelChangePasscode,
        }
    }
