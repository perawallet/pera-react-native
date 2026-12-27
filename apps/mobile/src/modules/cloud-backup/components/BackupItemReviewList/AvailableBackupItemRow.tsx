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

import { memo, useCallback } from 'react'
import { PWButton } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import {
    BACKUP_ITEM_COPY,
    type BackupItemKind,
} from '../../constants/backupItems'
import { BackupItemRow } from '../BackupItemRow'
import { useStyles } from './styles'

import type { BackupItemRowData } from '../../utils/backupItemRows'

type AvailableBackupItemRowProps = {
    kind: BackupItemKind
    item: BackupItemRowData
    isBusy: boolean
    onAdd: (id: string) => void
    onDelete: (id: string) => Promise<void>
}

const AvailableBackupItemRowComponent = ({
    kind,
    item,
    isBusy,
    onAdd,
    onDelete,
}: AvailableBackupItemRowProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    const handleAdd = useCallback(() => onAdd(item.id), [onAdd, item.id])
    const handleDelete = useCallback(
        () => void onDelete(item.id),
        [onDelete, item.id],
    )

    return (
        <BackupItemRow
            kind={kind}
            item={item}
            isBackedUp
            action={
                <PWButton
                    variant='secondary'
                    icon='plus'
                    paddingStyle='dense'
                    title={t(BACKUP_ITEM_COPY[kind].addActionKey)}
                    style={styles.addButton}
                    isLoading={isBusy}
                    onPress={handleAdd}
                    testID={`add_${kind}_from_backup_button`}
                />
            }
            trailing={
                <PWButton
                    variant='destructiveLight'
                    icon='trash'
                    paddingStyle='dense'
                    onPress={handleDelete}
                    testID={`delete_${kind}_from_backup_button`}
                    accessibilityLabel={t('common.delete.label')}
                />
            }
            testID={`backup_review_available_${kind}_${item.testIDSuffix}`}
        />
    )
}

export const AvailableBackupItemRow = memo(AvailableBackupItemRowComponent)
