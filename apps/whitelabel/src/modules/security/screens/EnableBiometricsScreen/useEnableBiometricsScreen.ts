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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useBiometrics } from '@perawallet/wallet-core-security'
import { logger } from '@perawallet/wallet-core-shared'
import type { OnboardingStackParamList } from '@navigation/types'
import { useT } from '../../../../i18n'

type UseEnableBiometricsScreenResult = {
    isAvailable: boolean
    isEnabling: boolean
    enable: () => Promise<void>
    skip: () => void
}

export const useEnableBiometricsScreen =
    (): UseEnableBiometricsScreenResult => {
        const t = useT()
        const navigation =
            useNavigation<NativeStackNavigationProp<OnboardingStackParamList>>()
        const { checkBiometricsAvailable, enableBiometrics } = useBiometrics()
        const [isAvailable, setIsAvailable] = useState(false)
        const [isEnabling, setIsEnabling] = useState(false)
        const isEnablingRef = useRef(false)

        useEffect(() => {
            let isCancelled = false
            void checkBiometricsAvailable()
                .catch(error => {
                    logger.warn('Biometric availability check failed', {
                        error,
                    })
                    return false
                })
                .then(available => {
                    if (isCancelled) return
                    if (available) setIsAvailable(true)
                    else navigation.replace('BackupIntro')
                })
            return () => {
                isCancelled = true
            }
        }, [checkBiometricsAvailable, navigation])

        // Either outcome continues: the user can turn biometrics on later in
        // Settings, and a failed ceremony leaves the PIN as the way in.
        const enable = useCallback(async () => {
            if (isEnablingRef.current) return
            isEnablingRef.current = true
            setIsEnabling(true)
            try {
                const result = await enableBiometrics({
                    title: t('security.biometric.enable_prompt_title'),
                    cancelLabel: t('security.biometric.cancel_label'),
                })
                if (!result.ok) {
                    logger.info('Biometrics not enabled', {
                        reason: result.reason,
                    })
                }
            } catch (error) {
                logger.error('Enabling biometrics failed', { error })
            }
            setIsEnabling(false)
            navigation.navigate('BackupIntro')
        }, [enableBiometrics, navigation, t])

        const skip = useCallback(() => {
            navigation.navigate('BackupIntro')
        }, [navigation])

        return { isAvailable, isEnabling, enable, skip }
    }
