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
import { logger } from '@perawallet/wallet-core-shared'
import { returnToEarlierKeystore } from '@perawallet/wallet-extension-provider'
import { restartApp } from '@utils/restartApp'

type UseEarlierKeystorePromptActionsResult = {
    isReturning: boolean
    hasFailed: boolean
    returnToEarlierWallets: () => Promise<void>
}

export const useEarlierKeystorePromptActions =
    (): UseEarlierKeystorePromptActionsResult => {
        const [isReturning, setIsReturning] = useState(false)
        const [hasFailed, setHasFailed] = useState(false)

        const returnToEarlierWallets = useCallback(async () => {
            setHasFailed(false)
            setIsReturning(true)
            try {
                if (await returnToEarlierKeystore()) {
                    // Stays busy: a wallet added before the restart would be
                    // left in the store being closed.
                    restartApp()
                    return
                }
            } catch (error) {
                logger.error('Could not return to the earlier keystore', {
                    error,
                })
            }
            setHasFailed(true)
            setIsReturning(false)
        }, [])

        return { isReturning, hasFailed, returnToEarlierWallets }
    }
