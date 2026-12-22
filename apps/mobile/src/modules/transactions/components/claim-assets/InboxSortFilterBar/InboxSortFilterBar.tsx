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

import { PWDropdown, PWIcon, PWSwitch, PWText, PWView } from '@components/core'
import { useLanguage } from '@hooks/useLanguage'
import type { InboxSortOrder } from '@modules/transactions/screens/claim-assets/AssetTransferRequestsScreen/buildInboxRows'
import { useStyles } from './styles'

export type InboxSortFilterBarProps = {
    sortOrder: InboxSortOrder
    onSortOrderChange: (order: InboxSortOrder) => void
    isValuedOnly: boolean
    onValuedOnlyChange: (isValuedOnly: boolean) => void
}

export const InboxSortFilterBar = ({
    sortOrder,
    onSortOrderChange,
    isValuedOnly,
    onValuedOnlyChange,
}: InboxSortFilterBarProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const labels: Record<InboxSortOrder, string> = {
        value: t('asset_inbox.requests.sort_value'),
        network: t('asset_inbox.requests.sort_network'),
    }
    const orders: InboxSortOrder[] = ['value', 'network']

    return (
        <PWView style={styles.row}>
            <PWDropdown
                align='left'
                items={orders.map(order => ({
                    label: labels[order],
                    isSelected: order === sortOrder,
                    onPress: () => onSortOrderChange(order),
                    testID: `asset_inbox_sort_${order}`,
                }))}
            >
                <PWView
                    style={styles.sortTrigger}
                    testID='asset_inbox_sort'
                >
                    <PWText
                        variant='body'
                        weight={500}
                        numberOfLines={1}
                    >
                        {labels[sortOrder]}
                    </PWText>
                    <PWIcon
                        name='chevron-down'
                        size='sm'
                        variant='secondary'
                    />
                </PWView>
            </PWDropdown>
            <PWView style={styles.filter}>
                <PWText
                    variant='body'
                    numberOfLines={1}
                    style={styles.label}
                >
                    {t('asset_inbox.requests.valued_only')}
                </PWText>
                <PWSwitch
                    value={isValuedOnly}
                    onValueChange={onValuedOnlyChange}
                    testID='asset_inbox_valued_only'
                    accessibilityLabel={t('asset_inbox.requests.valued_only')}
                />
            </PWView>
        </PWView>
    )
}
