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

import { useCallback } from 'react'
import {
    useFoundAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { logger } from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'

export type UseFoundWalletsScreenResult = {
    foundAccounts: WalletAccount[]
    handleRestore: () => void
    handleNotNow: () => void
    handleDoNotShowAgain: () => void
}

export const useFoundWalletsScreen = (): UseFoundWalletsScreenResult => {
    const { t } = useLanguage()
    const { successToast, errorToast } = useToast()
    const { foundAccounts, restore, snooze, decline } = useFoundAccounts()

    const handleRestore = useCallback(() => {
        let restored: WalletAccount[]
        try {
            restored = restore()
        } catch (error) {
            // The offer stays, so the user can try again or dismiss it.
            logger.error('Restoring the wallets found on this device failed', {
                error,
            })
            errorToast(t('account_recovery.found_wallets.restore_failed'), '')
            return
        }
        // Every offered key was claimed since the offer; nothing was added.
        if (restored.length === 0) return
        successToast(t('account_recovery.found_wallets.restored_toast'), '')
    }, [restore, successToast, errorToast, t])

    return {
        foundAccounts,
        handleRestore,
        handleNotNow: snooze,
        handleDoNotShowAgain: decline,
    }
}
