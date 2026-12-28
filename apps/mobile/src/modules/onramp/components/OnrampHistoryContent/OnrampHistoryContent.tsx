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

import {
    PWButton,
    PWFlatList,
    PWLoadingIndicator,
    PWView,
} from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { EmptyView } from '@components/EmptyView'
import { OfflineTolerantView } from '@components/OfflineTolerantView'
import { FilterSelection } from '@components/FilterSelection'
import { useLanguage } from '@hooks/useLanguage'
import type {
    OnrampStatus,
    RampHistoryItem,
} from '@perawallet/wallet-core-onramp'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { ONRAMP_STATUS_DESCRIPTORS } from '../OnrampStatusBadge'
import { useOnrampHistory } from './useOnrampHistory'
import { useStyles } from './styles'

const STATUS_FILTER_VALUES: Nullable<OnrampStatus>[] = [
    null,
    'pending',
    'in_progress',
    'completed',
    'failed',
    'cancelled',
]

const END_REACHED_THRESHOLD = 0.3

export type OnrampHistoryContentProps = {
    /** True when the History tab is visible — gates polling/refetch. */
    isActive?: boolean
}

export const OnrampHistoryContent = ({
    isActive = true,
}: OnrampHistoryContentProps) => {
    const { t } = useLanguage()
    const styles = useStyles()

    const {
        items,
        statusFilter,
        setStatusFilter,
        isLoading,
        isFetchingNextPage,
        isError,
        isOffline,
        isAccountNotOnDevice,
        refetch,
        handleEndReached,
        renderItem,
        ItemSeparator,
    } = useOnrampHistory(isActive)

    const renderFilters = () => (
        <FilterSelection<Nullable<OnrampStatus>>
            options={STATUS_FILTER_VALUES.map(value => ({
                value,
                label:
                    value === null
                        ? t('onramp.history.filter_all')
                        : t(ONRAMP_STATUS_DESCRIPTORS[value].labelKey),
                testID: `onramp-history-filter-${value ?? 'all'}`,
            }))}
            selectedValue={statusFilter}
            onSelect={setStatusFilter}
            contentContainerStyle={styles.filterContent}
        />
    )

    const renderEmpty = () => {
        if (isAccountNotOnDevice) {
            return (
                <EmptyState
                    visual='purchases'
                    placement='tab'
                    title={t('onramp.history.not_on_device_title')}
                    body={t('onramp.history.not_on_device_body')}
                />
            )
        }
        if (isOffline) {
            return (
                <OfflineTolerantView
                    isOffline
                    onRetry={refetch}
                >
                    {null}
                </OfflineTolerantView>
            )
        }
        if (isError) {
            return (
                <EmptyView
                    icon='info'
                    title={t('onramp.history.error_title')}
                    body={t('onramp.history.error_body')}
                    button={
                        <PWButton
                            variant='link'
                            title={t('common.retry.label')}
                            onPress={refetch}
                        />
                    }
                />
            )
        }
        if (isLoading) {
            return (
                <EmptyView
                    isLoading
                    loadingStyle={styles.listContent}
                    body=''
                />
            )
        }
        return (
            <EmptyState
                visual='purchases'
                placement='tab'
                title={t('onramp.history.empty_title')}
                body={t('onramp.history.empty_body')}
            />
        )
    }

    return (
        <PWView style={styles.root}>
            {/* Fixed filter row above the list (not in the list header) so it
                doesn't bounce when an empty result set changes the list
                height. The wrapper is the flex child (content height), which
                stops the horizontal scroll view from taking flex space and
                pushing the list down. */}
            <PWView style={styles.filterBar}>{renderFilters()}</PWView>
            <PWFlatList<RampHistoryItem>
                pauseSyncOnInteraction
                key={statusFilter ?? 'all'}
                style={styles.list}
                data={items}
                renderItem={renderItem}
                keyExtractor={item => item.id}
                ItemSeparatorComponent={ItemSeparator}
                contentContainerStyle={styles.listContent}
                onEndReached={handleEndReached}
                onEndReachedThreshold={END_REACHED_THRESHOLD}
                ListEmptyComponent={renderEmpty()}
                ListFooterComponent={
                    isFetchingNextPage ? (
                        <PWView style={styles.footer}>
                            <PWLoadingIndicator />
                        </PWView>
                    ) : null
                }
            />
        </PWView>
    )
}
