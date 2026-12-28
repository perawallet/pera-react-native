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
    useContactsStore,
    type Contact,
} from '@perawallet/wallet-core-contacts'
import {
    contactAddressEntries,
    deriveBackupContactReview,
    useBackupSyncStateStore,
    type BackupContactReview,
} from '@perawallet/wallet-core-backup'
import {
    useBackupItemReview,
    type UseBackupItemReviewResult,
} from './useBackupItemReview'

/** `address` is the one the row shows: the first in `CHAIN_FAMILIES` order. */
export type BackupContact = Contact & { address: string }

export type UseBackupContactReviewResult = Pick<
    UseBackupItemReviewResult<BackupContact>,
    'isBackedUp' | 'isBusy' | 'addFromBackup' | 'deleteFromBackup'
> & {
    contacts: BackupContact[]
    backedUpContacts: BackupContact[]
    notBackedUpContacts: BackupContact[]
    /** Contacts the backup holds that this device deleted, with their names. */
    availableFromBackup: BackupContactReview['availableFromBackup']
    backUpContact: (id: string) => void
}

const getContactId = (contact: BackupContact) => contact.id

export const useBackupContactReview = (): UseBackupContactReviewResult => {
    const storedContacts = useContactsStore(state => state.contacts)
    const contacts = useMemo(
        () =>
            storedContacts.flatMap(contact => {
                const [first] = contactAddressEntries(contact.addresses)
                return first ? [{ ...contact, address: first.address }] : []
            }),
        [storedContacts],
    )
    const syncState = useBackupSyncStateStore(state => state.syncState)

    const review = useMemo(
        () =>
            deriveBackupContactReview(
                syncState,
                storedContacts.map(contact => contact.id),
            ),
        [syncState, storedContacts],
    )

    const { backedUpItems, notBackedUpItems, backUp, ...actions } =
        useBackupItemReview({
            kind: 'contact',
            items: contacts,
            getId: getContactId,
            backedUpIds: review.backedUp,
            notBackedUpIds: review.notBackedUp,
        })

    return {
        ...actions,
        contacts,
        backedUpContacts: backedUpItems,
        notBackedUpContacts: notBackedUpItems,
        availableFromBackup: review.availableFromBackup,
        backUpContact: backUp,
    }
}
