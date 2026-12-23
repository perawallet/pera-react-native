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
import type { I18nKey } from '@perawallet/wallet-core-chain-contract'
import { PWScreen, PWView } from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { ListItemDivider } from '@components/ListItemDivider'
import { useLanguage } from '@hooks/useLanguage'
import {
    BACKUP_ITEM_COPY,
    type BackupItemKind,
} from '../../constants/backupItems'
import { BackupReviewCard } from '../BackupReviewCard'
import { BackupSyncStatusRow } from '../BackupSyncStatusRow'
import { DeviceBackupItemRow } from '../DeviceBackupItemRow'
import { SectionHeading } from '../SectionHeading'
import { useStyles } from './styles'

import type { BackupItemRowData } from '../../utils/backupItemRows'

export type BackupItemListProps = {
    kind: BackupItemKind
    items: BackupItemRowData[]
    isBackedUp: (id: string) => boolean
    notBackedUpCount: number
    availableFromBackupCount: number
    isBusy: (id: string) => boolean
    onBackUp: (id: string) => void
    onReview: () => void
    emptyTitleKey: I18nKey
    emptyBodyKey: I18nKey
    isLoading?: boolean
}

export const BackupItemList = ({
    kind,
    items,
    isBackedUp,
    notBackedUpCount,
    availableFromBackupCount,
    isBusy,
    onBackUp,
    onReview,
    emptyTitleKey,
    emptyBodyKey,
    isLoading,
}: BackupItemListProps) => {
    const { t } = useLanguage()
    const styles = useStyles()
    const copy = BACKUP_ITEM_COPY[kind]

    if (items.length === 0 && availableFromBackupCount === 0) {
        return (
            <PWScreen testID={`cloud_backup_${kind}s_screen`}>
                <EmptyState
                    visual={copy.emptyVisual}
                    placement='screen'
                    title={t(emptyTitleKey)}
                    body={t(emptyBodyKey)}
                    isLoading={isLoading}
                />
            </PWScreen>
        )
    }

    return (
        <PWScreen testID={`cloud_backup_${kind}s_screen`}>
            <PWView style={styles.container}>
                <BackupSyncStatusRow />
                <BackupReviewCard
                    title={t(copy.reviewTitleKey)}
                    lines={[
                        ...(notBackedUpCount > 0
                            ? [
                                  {
                                      icon: 'cloud-off' as const,
                                      isNegative: true,
                                      label: t(copy.notBackedUpCountKey, {
                                          count: notBackedUpCount,
                                      }),
                                  },
                              ]
                            : []),
                        ...(availableFromBackupCount > 0
                            ? [
                                  {
                                      icon: 'cloud-download' as const,
                                      isNegative: false,
                                      label: t(copy.availableCountKey, {
                                          count: availableFromBackupCount,
                                      }),
                                  },
                              ]
                            : []),
                    ]}
                    actionLabel={t(copy.reviewActionKey)}
                    onReview={onReview}
                    testID={`${kind}s_to_review_card`}
                />
                <PWView style={styles.section}>
                    <SectionHeading
                        title={t(copy.deviceTitleKey)}
                        subtitle={t(copy.deviceSubtitleKey)}
                    />
                    <PWView>
                        {items.map((item, index) => (
                            <Fragment key={item.id}>
                                {index > 0 && <ListItemDivider />}
                                <DeviceBackupItemRow
                                    kind={kind}
                                    item={item}
                                    isBackedUp={isBackedUp(item.id)}
                                    isBusy={isBusy(item.id)}
                                    onBackUp={onBackUp}
                                    testID={`cloud_backup_${kind}_${item.testIDSuffix}`}
                                    backUpTestID={`cloud_backup_${kind}_back_up`}
                                />
                            </Fragment>
                        ))}
                    </PWView>
                </PWView>
            </PWView>
        </PWScreen>
    )
}
