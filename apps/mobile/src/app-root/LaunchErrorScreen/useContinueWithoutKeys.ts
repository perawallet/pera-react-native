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

import { useCallback, useState } from 'react'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { oweNewPin, PIN_RECORD_KEY_ID } from '@perawallet/wallet-core-security'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import {
    getProvider,
    hasKeyMaterial,
    startReplacementKeystore,
} from '@perawallet/wallet-extension-provider'
import { useLanguage } from '@hooks/useLanguage'
import { restartApp } from '@utils/restartApp'

type UseContinueWithoutKeysResult = {
    isConfirming: boolean
    isContinuing: boolean
    errorKey: Nullable<I18nKey>
    openConfirm: () => void
    closeConfirm: () => void
    continueWithoutKeys: () => Promise<void>
}

const FAILED_KEY = i18nKey('app.initialization_failed.keystore_missing.failed')

/**
 * Lets someone past a wallet whose master key is gone, onto a second, empty
 * keystore. The locked records stay where they are.
 */
export const useContinueWithoutKeys = (): UseContinueWithoutKeysResult => {
    const { t } = useLanguage()
    const [isConfirming, setIsConfirming] = useState(false)
    const [isContinuing, setIsContinuing] = useState(false)
    const [errorKey, setErrorKey] = useState<Nullable<I18nKey>>(null)

    const openConfirm = useCallback(() => setIsConfirming(true), [])
    const closeConfirm = useCallback(() => {
        setErrorKey(null)
        setIsConfirming(false)
    }, [])

    const continueWithoutKeys = useCallback(async () => {
        setErrorKey(null)
        setIsContinuing(true)
        try {
            // The PIN is locked with the missing key, so the device's own lock
            // is the only check left before the accounts show.
            const owner = await getProvider().biometrics.confirmDeviceOwner(
                t('app.initialization_failed.keystore_missing.prompt'),
            )
            if (owner === 'cancelled') return
            if (owner === 'no-passcode') {
                setErrorKey(
                    i18nKey(
                        'app.initialization_failed.keystore_missing.no_passcode',
                    ),
                )
                return
            }
            if (owner === 'failed') {
                setErrorKey(FAILED_KEY)
                return
            }
            const result = await startReplacementKeystore(
                () => !hasKeyMaterial(PIN_RECORD_KEY_ID) || oweNewPin(),
            )
            if (result === 'failed') {
                setErrorKey(FAILED_KEY)
                return
            }
            restartApp()
        } catch (error) {
            logger.error('Could not continue without the wallet keys', {
                error,
            })
            setErrorKey(FAILED_KEY)
        } finally {
            setIsContinuing(false)
        }
    }, [t])

    return {
        isConfirming,
        isContinuing,
        errorKey,
        openConfirm,
        closeConfirm,
        continueWithoutKeys,
    }
}
