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

import type {
    BackupContactReview,
    BackupPasskey,
    BackupPasskeyReview,
} from '@perawallet/wallet-core-backup'
import type { Contact } from '@perawallet/wallet-core-contacts'
import { truncateMiddle } from '@perawallet/wallet-core-shared'
import type { BackupContact } from '../hooks/useBackupContactReview'

/** What a review or list row shows, whichever kind of item it is. */
export type BackupItemRowData = {
    id: string
    /** Ends the row's testID. */
    testIDSuffix: string
    title: string
    subtitle?: string
    /** Absent for a contact held only in the backup: there is no local record
     *  to take an avatar image from. */
    contact?: Contact
}

export const contactRow = (contact: BackupContact): BackupItemRowData => ({
    ...availableContactRow(contact),
    contact,
})

/** The name is the cached label: the local stores cannot name a contact that
 *  is not on this device. */
export const availableContactRow = ({
    id,
    address,
    name,
}: BackupContactReview['availableFromBackup'][number]): BackupItemRowData => ({
    id,
    testIDSuffix: address,
    title: name,
    subtitle: truncateMiddle(address),
})

export const passkeyRow = ({
    credentialId,
    displayName,
    origin,
}: BackupPasskey): BackupItemRowData => {
    // The same fallback `collectPasskeyPayloads` caches for a credential only
    // the backup holds, so a row reads the same either side of a restore.
    const title = displayName ?? origin
    return {
        id: credentialId,
        testIDSuffix: credentialId,
        title,
        subtitle: origin === title ? undefined : origin,
    }
}

export const availablePasskeyRow = ({
    credentialId,
    label,
}: BackupPasskeyReview['availableFromBackup'][number]): BackupItemRowData => ({
    id: credentialId,
    testIDSuffix: credentialId,
    title: label,
})
