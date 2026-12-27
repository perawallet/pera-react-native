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
import {
    useAccountsStore,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    accountBackupAddresses,
    deriveBackupAccountReview,
    backupBusyItemKey,
    useBackupReviewActionMutation,
    useBackupSyncActivityStore,
    useBackupSyncStateStore,
    type BackupAccountReview,
    type BackupItemKind,
    type BackupReviewAction,
} from '@perawallet/wallet-core-backup'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    NoConnectionError,
    logger,
    toError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useErrorToast } from '@hooks/useErrorToast'
import { backupAccountsOf, type BackupAccount } from '../utils/backupAddress'

export type UseBackupAccountReviewResult = {
    backedUpAccounts: WalletAccount[]
    notBackedUpAccounts: BackupAccount[]
    /** Accounts the backup holds that this device deleted. */
    availableFromBackup: BackupAccountReview['availableFromBackup']
    isBackedUp: (address: string) => boolean
    /** True while a review action on this row is queued or running, even
     *  one started before the screen was last opened. */
    isBusy: (address: string) => boolean
    backUpAccount: (address: string) => void
    addFromBackup: (address: string) => void
    deleteFromBackup: (
        address: string,
        accountKind: Nullable<BackupItemKind>,
    ) => void
}

const TOAST_KEY: Record<
    BackupReviewAction,
    { success: I18nKey; error: I18nKey }
> = {
    backUp: {
        success: i18nKey('cloud_backup.accounts.back_up_success'),
        error: i18nKey('cloud_backup.accounts.back_up_error'),
    },
    add: {
        success: i18nKey('cloud_backup.accounts.add_success'),
        error: i18nKey('cloud_backup.accounts.add_error'),
    },
    delete: {
        success: i18nKey('cloud_backup.accounts.delete_success'),
        error: i18nKey('cloud_backup.accounts.delete_error'),
    },
}

export const useBackupAccountReview = (): UseBackupAccountReviewResult => {
    const { t } = useLanguage()
    const { showToast, errorToast } = useToast()
    const { showError } = useErrorToast()
    const busyItems = useBackupSyncActivityStore(state => state.busyItems)
    const accounts = useAccountsStore(state => state.accounts)
    const syncState = useBackupSyncStateStore(state => state.syncState)

    const backupAccounts = useMemo(() => backupAccountsOf(accounts), [accounts])
    const addresses = useMemo(
        () =>
            backupAccounts.map(({ account }) =>
                accountBackupAddresses(account),
            ),
        [backupAccounts],
    )

    const review = useMemo(
        () => deriveBackupAccountReview(syncState, addresses),
        [syncState, addresses],
    )

    const { mutate } = useBackupReviewActionMutation('account', {
        onSuccess: (result, { action }) => {
            showToast(
                result === 'deferred'
                    ? {
                          title: t('cloud_backup.accounts.back_up_deferred'),
                          body: '',
                          type: 'info',
                      }
                    : {
                          title: t(TOAST_KEY[action].success),
                          body: '',
                          type: 'success',
                      },
            )
        },
        onError: (error, { action, id }) => {
            logger.warn('useBackupAccountReview: review action failed', {
                action,
                address: id,
                error: toError(error).message,
            })
            if (error instanceof NoConnectionError) {
                showError(error)
                return
            }
            errorToast(t(TOAST_KEY[action].error), '')
        },
    })

    const backUpAccount = useCallback(
        (address: string) => mutate({ action: 'backUp', id: address }),
        [mutate],
    )
    const addFromBackup = useCallback(
        (address: string) => mutate({ action: 'add', id: address }),
        [mutate],
    )
    const deleteFromBackup = useCallback(
        (address: string, accountKind: Nullable<BackupItemKind>) =>
            mutate({ action: 'delete', id: address, accountKind }),
        [mutate],
    )

    const byAddress = useMemo(
        () =>
            new Map(
                backupAccounts.map(
                    backupAccount =>
                        [backupAccount.address, backupAccount] as const,
                ),
            ),
        [backupAccounts],
    )

    const notBackedUpAccounts = useMemo(
        () =>
            review.notBackedUp.flatMap(address => {
                const backupAccount = byAddress.get(address)
                return backupAccount ? [backupAccount] : []
            }),
        [review.notBackedUp, byAddress],
    )

    const backedUpAccounts = useMemo(
        () =>
            backupAccounts
                .filter(({ address }) => review.backedUp.has(address))
                .map(({ account }) => account),
        [backupAccounts, review.backedUp],
    )

    return {
        backedUpAccounts,
        notBackedUpAccounts,
        availableFromBackup: review.availableFromBackup,
        isBackedUp: useCallback(
            (address: string) => review.backedUp.has(address),
            [review.backedUp],
        ),
        isBusy: useCallback(
            (address: string) =>
                busyItems.includes(backupBusyItemKey('account', address)),
            [busyItems],
        ),
        backUpAccount,
        addFromBackup,
        deleteFromBackup,
    }
}
