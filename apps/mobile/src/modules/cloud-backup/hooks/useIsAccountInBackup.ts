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

import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import {
    isAddressInBackup,
    isBackupOfAnotherHolder,
    keylessBackupKindsOf,
    useBackupSyncStateStore,
} from '@perawallet/wallet-core-backup'

/** Whether the backup holds any of the account's items, restorable or not.
 *  Read directly rather than through `useBackupAccountReview`, which re-renders
 *  on every account and sync-state change. */
export const useIsAccountInBackup = (address: string): boolean =>
    useBackupSyncStateStore(state =>
        isAddressInBackup(state.syncState, address),
    )

/** Whether the backup's copy belongs to an account that signs for `address`,
 *  which `account` only watches or holds without a key. */
export const useIsBackupOfAnotherHolder = (
    account: WalletAccount,
    address: string,
): boolean =>
    useBackupSyncStateStore(state => {
        const kinds = keylessBackupKindsOf(account)
        return (
            kinds !== null &&
            isBackupOfAnotherHolder(state.syncState, address, kinds)
        )
    })
