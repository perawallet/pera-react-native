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
import { useLanguage } from '@hooks/useLanguage'
import { useBottomSheet } from '@modules/bottom-sheet'
import {
    BACKUP_ITEM_COPY,
    type BackupItemKind,
} from '../../constants/backupItems'
import { DeleteFromBackupSheet } from '../DeleteFromBackupSheet'

export type UseBackupItemReviewListParams = {
    kind: BackupItemKind
    hasNotBackedUpItems: boolean
    deleteFromBackup: (id: string) => void
}

export type UseBackupItemReviewListResult = {
    isExpanded: boolean
    onToggleExpanded: () => void
    onDelete: (id: string) => Promise<void>
}

export const useBackupItemReviewList = ({
    kind,
    hasNotBackedUpItems,
    deleteFromBackup,
}: UseBackupItemReviewListParams): UseBackupItemReviewListResult => {
    const { t } = useLanguage()
    const { request: requestBottomSheet } = useBottomSheet()

    // Without a Not Backed Up section below it, the collapsed card is the
    // whole screen.
    const [isExpanded, setIsExpanded] = useState(() => !hasNotBackedUpItems)

    const onDelete = useCallback(
        async (id: string) => {
            const confirmed = await requestBottomSheet<boolean>({
                contents: (
                    <DeleteFromBackupSheet
                        title={t(BACKUP_ITEM_COPY[kind].deleteSheetTitleKey)}
                        message={t(BACKUP_ITEM_COPY[kind].deleteSheetBodyKey)}
                    />
                ),
                options: { size: 'auto', enablePanDownToClose: true },
            })
            if (confirmed === true) deleteFromBackup(id)
        },
        [requestBottomSheet, deleteFromBackup, t, kind],
    )

    return {
        isExpanded,
        onToggleExpanded: useCallback(
            () => setIsExpanded(current => !current),
            [],
        ),
        onDelete,
    }
}
