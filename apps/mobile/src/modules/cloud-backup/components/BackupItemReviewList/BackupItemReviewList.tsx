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

import { Fragment } from 'react'
import { PWIcon, PWScreen, PWTouchableOpacity, PWView } from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { ExpandablePanel } from '@components/ExpandablePanel'
import { ListItemDivider } from '@components/ListItemDivider'
import { useLanguage } from '@hooks/useLanguage'
import {
    BACKUP_ITEM_COPY,
    type BackupItemKind,
} from '../../constants/backupItems'
import { BackupSyncStatusRow } from '../BackupSyncStatusRow'
import { DeviceBackupItemRow } from '../DeviceBackupItemRow'
import { SectionHeading } from '../SectionHeading'
import { AvailableBackupItemRow } from './AvailableBackupItemRow'
import { useStyles } from './styles'

import type { BackupItemRowData } from '../../utils/backupItemRows'
import type { UseBackupItemReviewListResult } from './useBackupItemReviewList'

export type BackupItemReviewListProps = UseBackupItemReviewListResult & {
    kind: BackupItemKind
    availableItems: BackupItemRowData[]
    notBackedUpItems: BackupItemRowData[]
    isBusy: (id: string) => boolean
    onAdd: (id: string) => void
    onBackUp: (id: string) => void
    isLoading?: boolean
}

export const BackupItemReviewList = ({
    kind,
    availableItems,
    notBackedUpItems,
    isExpanded,
    isBusy,
    onToggleExpanded,
    onAdd,
    onDelete,
    onBackUp,
    isLoading,
}: BackupItemReviewListProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const copy = BACKUP_ITEM_COPY[kind]

    if (availableItems.length === 0 && notBackedUpItems.length === 0) {
        return (
            <PWScreen testID={`cloud_backup_${kind}s_review_screen`}>
                <EmptyState
                    visual='backup'
                    placement='screen'
                    title={t(copy.reviewEmptyTitleKey)}
                    body={t(copy.reviewEmptyBodyKey)}
                    isLoading={isLoading}
                />
            </PWScreen>
        )
    }

    return (
        <PWScreen testID={`cloud_backup_${kind}s_review_screen`}>
            <PWView style={styles.container}>
                <BackupSyncStatusRow />
                {availableItems.length > 0 && (
                    <PWView style={styles.card}>
                        <PWTouchableOpacity
                            style={styles.cardHeader}
                            onPress={onToggleExpanded}
                            testID={`add_${kind}_from_backup_toggle`}
                        >
                            <PWView style={styles.cardHeading}>
                                <SectionHeading
                                    title={t(copy.addFromBackupTitleKey)}
                                    subtitle={t(copy.addFromBackupSubtitleKey)}
                                    count={availableItems.length}
                                />
                            </PWView>
                            <PWIcon
                                name={
                                    isExpanded
                                        ? 'chevron-down'
                                        : 'chevron-right'
                                }
                                variant='secondary'
                            />
                        </PWTouchableOpacity>
                        <ExpandablePanel isExpanded={isExpanded}>
                            <PWView style={styles.cardRows}>
                                {availableItems.map((entry, index) => (
                                    <Fragment key={entry.id}>
                                        {index > 0 && <ListItemDivider />}
                                        <AvailableBackupItemRow
                                            kind={kind}
                                            item={entry}
                                            isBusy={isBusy(entry.id)}
                                            onAdd={onAdd}
                                            onDelete={onDelete}
                                        />
                                    </Fragment>
                                ))}
                            </PWView>
                        </ExpandablePanel>
                    </PWView>
                )}

                {notBackedUpItems.length > 0 && (
                    <PWView style={styles.section}>
                        <SectionHeading
                            title={t(copy.notBackedUpTitleKey)}
                            subtitle={t(copy.notBackedUpSubtitleKey)}
                            count={notBackedUpItems.length}
                        />
                        <PWView>
                            {notBackedUpItems.map((item, index) => (
                                <Fragment key={item.id}>
                                    {index > 0 && <ListItemDivider />}
                                    <DeviceBackupItemRow
                                        kind={kind}
                                        item={item}
                                        isBackedUp={false}
                                        isBusy={isBusy(item.id)}
                                        onBackUp={onBackUp}
                                        testID={`backup_review_not_backed_up_${kind}_${item.testIDSuffix}`}
                                        backUpTestID={`backup_review_${kind}_back_up_button`}
                                    />
                                </Fragment>
                            ))}
                        </PWView>
                    </PWView>
                )}
            </PWView>
        </PWScreen>
    )
}
