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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useBackupContactReview } from '../../hooks/useBackupContactReview'
import type { CloudBackupStackParamList } from '../../routes/types'
import { contactRow, type BackupItemRowData } from '../../utils/backupItemRows'

type UseCloudBackupContactsResult = {
    items: BackupItemRowData[]
    isBackedUp: (id: string) => boolean
    notBackedUpCount: number
    availableFromBackupCount: number
    isBusy: (id: string) => boolean
    onBackUp: (id: string) => void
    onReview: () => void
}

export const useCloudBackupContacts = (): UseCloudBackupContactsResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<CloudBackupStackParamList>>()
    const {
        contacts,
        isBackedUp,
        notBackedUpContacts,
        availableFromBackup,
        isBusy,
        backUpContact,
    } = useBackupContactReview()

    return {
        items: useMemo(() => contacts.map(contactRow), [contacts]),
        isBackedUp,
        notBackedUpCount: notBackedUpContacts.length,
        availableFromBackupCount: availableFromBackup.length,
        isBusy,
        onBackUp: backUpContact,
        onReview: useCallback(
            () => navigation.navigate('CloudBackupContactsReview'),
            [navigation],
        ),
    }
}
