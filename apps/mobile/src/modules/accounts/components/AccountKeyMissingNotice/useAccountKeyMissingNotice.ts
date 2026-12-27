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
import {
    getAllAccounts,
    useIsAccountKeyMissing,
    useRemoveAccount,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { navigationRef } from '@routes/navigationRef'

export type UseAccountKeyMissingNoticeResult = {
    isKeyMissing: boolean
    isConfirmVisible: boolean
    handleOpenConfirm: () => void
    handleCloseConfirm: () => void
    handleRemoveAndRestore: () => Promise<void>
}

export const useAccountKeyMissingNotice = (
    account: WalletAccount,
): UseAccountKeyMissingNoticeResult => {
    const isKeyMissing = useIsAccountKeyMissing(account.id)
    const removeAccount = useRemoveAccount()
    const [isConfirmVisible, setIsConfirmVisible] = useState(false)

    const handleOpenConfirm = useCallback(() => setIsConfirmVisible(true), [])
    const handleCloseConfirm = useCallback(() => setIsConfirmVisible(false), [])

    // Every import path rejects an address the wallet still holds, so the
    // record has to go before the recovery phrase can bring the account back.
    const handleRemoveAndRestore = useCallback(async () => {
        setIsConfirmVisible(false)
        // Accounts rekeyed to it stay: they name its address, which the
        // restore brings back with a key that can sign for them again.
        await removeAccount(account.id, { allowRekeyedDependents: true })
        // With no account left, the root navigator already shows onboarding.
        if (getAllAccounts().length > 0) {
            navigationRef.navigate('AddAccount', {
                screen: 'ImportAccountOptions',
            })
        }
    }, [account.id, removeAccount])

    return {
        isKeyMissing,
        isConfirmVisible,
        handleOpenConfirm,
        handleCloseConfirm,
        handleRemoveAndRestore,
    }
}
