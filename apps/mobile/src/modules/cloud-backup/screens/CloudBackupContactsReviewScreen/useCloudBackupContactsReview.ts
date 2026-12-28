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
    useBackupItemReviewList,
    type BackupItemReviewListProps,
} from '../../components/BackupItemReviewList'
import { useBackupContactReview } from '../../hooks/useBackupContactReview'
import { availableContactRow, contactRow } from '../../utils/backupItemRows'

type UseCloudBackupContactsReviewResult = Omit<
    BackupItemReviewListProps,
    'kind'
>

export const useCloudBackupContactsReview =
    (): UseCloudBackupContactsReviewResult => {
        const {
            availableFromBackup,
            notBackedUpContacts,
            isBusy,
            addFromBackup,
            deleteFromBackup,
            backUpContact,
        } = useBackupContactReview()
        const list = useBackupItemReviewList({
            kind: 'contact',
            hasNotBackedUpItems: notBackedUpContacts.length > 0,
            deleteFromBackup,
        })

        return {
            ...list,
            availableItems: useMemo(
                () => availableFromBackup.map(availableContactRow),
                [availableFromBackup],
            ),
            notBackedUpItems: useMemo(
                () => notBackedUpContacts.map(contactRow),
                [notBackedUpContacts],
            ),
            isBusy,
            onAdd: addFromBackup,
            onBackUp: backUpContact,
        }
    }
