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

import { useMemo } from 'react'
import {
    deriveBackupPasskeyReview,
    useBackupSyncStateStore,
    type BackupPasskey,
    type BackupPasskeyReview,
} from '@perawallet/wallet-core-backup'
import {
    useBackupItemReview,
    type UseBackupItemReviewResult,
} from './useBackupItemReview'
import { useProvenPasskeysQuery } from './useProvenPasskeysQuery'

export type UseBackupPasskeyReviewResult = Pick<
    UseBackupItemReviewResult<BackupPasskey>,
    'isBackedUp' | 'isBusy' | 'addFromBackup' | 'deleteFromBackup'
> & {
    passkeys: BackupPasskey[]
    backedUpPasskeys: BackupPasskey[]
    notBackedUpPasskeys: BackupPasskey[]
    /** Credentials the backup holds that this device deleted, with the label
     *  cached when they were pulled. */
    availableFromBackup: BackupPasskeyReview['availableFromBackup']
    isLoading: boolean
    backUpPasskey: (credentialId: string) => void
}

const getCredentialId = (passkey: BackupPasskey) => passkey.credentialId

export const useBackupPasskeyReview = (): UseBackupPasskeyReviewResult => {
    const { passkeys, isLoading } = useProvenPasskeysQuery()
    const syncState = useBackupSyncStateStore(state => state.syncState)

    // Only a credential this device has proven it can re-derive is offered for
    // review: the rest can never be restored, so backing them up would promise
    // something the restore path cannot keep.
    const credentialIds = useMemo(
        () => passkeys.map(getCredentialId),
        [passkeys],
    )

    const review = useMemo(
        () => deriveBackupPasskeyReview(syncState, credentialIds),
        [syncState, credentialIds],
    )

    const { backedUpItems, notBackedUpItems, backUp, ...actions } =
        useBackupItemReview({
            kind: 'passkey',
            items: passkeys,
            getId: getCredentialId,
            backedUpIds: review.backedUp,
            notBackedUpIds: review.notBackedUp,
        })

    return {
        ...actions,
        passkeys,
        backedUpPasskeys: backedUpItems,
        notBackedUpPasskeys: notBackedUpItems,
        availableFromBackup: review.availableFromBackup,
        isLoading,
        backUpPasskey: backUp,
    }
}
