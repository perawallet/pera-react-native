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

import { useCallback, useMemo } from 'react'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { isAccountRestorableFromLatestSync, type SyncState } from '../models'
import { useBackupSyncStateStore, useCloudBackupStore } from '../store'
import { accountBackupAddresses } from '../sync'

type CloudBackupCover = {
    backupId: Nullable<string>
    credentialsConfirmed: boolean
    syncState: Nullable<SyncState>
}

const isCoveredByCloudBackup = (
    { backupId, credentialsConfirmed, syncState }: CloudBackupCover,
    addresses: readonly string[],
): boolean =>
    backupId !== null &&
    credentialsConfirmed &&
    syncState?.backupId === backupId &&
    isAccountRestorableFromLatestSync(syncState, addresses)

/** `useIsAccountCoveredByCloudBackup` for code that can't use a hook; reads the stores as they are now. */
export const isAccountCoveredByCloudBackup = (
    account: WalletAccount,
): boolean => {
    const { backupId, credentialsConfirmed } = useCloudBackupStore.getState()
    const { syncState } = useBackupSyncStateStore.getState()
    return isCoveredByCloudBackup(
        { backupId, credentialsConfirmed, syncState },
        accountBackupAddresses(account),
    )
}

export const useIsAccountCoveredByCloudBackup = (
    account: Maybe<WalletAccount>,
): boolean => {
    const backupId = useCloudBackupStore(state => state.backupId)
    const credentialsConfirmed = useCloudBackupStore(
        state => state.credentialsConfirmed,
    )
    const addresses = useMemo(
        () => (account ? accountBackupAddresses(account) : []),
        [account],
    )
    return useBackupSyncStateStore(state =>
        isCoveredByCloudBackup(
            { backupId, credentialsConfirmed, syncState: state.syncState },
            addresses,
        ),
    )
}

/** `useIsAccountCoveredByCloudBackup` as a check, for testing a list of accounts. */
export const useCloudBackupCoverCheck = (): ((
    account: WalletAccount,
) => boolean) => {
    const backupId = useCloudBackupStore(state => state.backupId)
    const credentialsConfirmed = useCloudBackupStore(
        state => state.credentialsConfirmed,
    )
    const syncState = useBackupSyncStateStore(state => state.syncState)
    return useCallback(
        (account: WalletAccount) =>
            isCoveredByCloudBackup(
                { backupId, credentialsConfirmed, syncState },
                accountBackupAddresses(account),
            ),
        [backupId, credentialsConfirmed, syncState],
    )
}
