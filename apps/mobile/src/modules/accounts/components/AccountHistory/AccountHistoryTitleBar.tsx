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

import { memo } from 'react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { PWButton, PWText, PWView } from '@components/core'
import { FilterSelection, type FilterOption } from '@components/FilterSelection'
import { ChainLabel } from '@modules/chain-ui/icon'
import { HistoryFailedNotice } from '@modules/transactions'
import { useLanguage } from '@hooks/useLanguage'
import { useStyles } from './styles'

export type AccountHistoryTitleBarProps = {
    /** The network the history is narrowed to; null is All. */
    chainId: Nullable<ChainId>
    /** Empty on a single-network account: its network is labelled instead. */
    chainFilterOptions: FilterOption<Nullable<ChainId>>[]
    onSelectChain: (chainId: Nullable<ChainId>) => void
    /** Networks whose history failed while others' rows show; empty hides the notice. */
    failedNetworkNames: string[]
    /** Networks without a history service; named with no retry, since it can only fail again. */
    unavailableNetworkNames: string[]
    onRetryFailed: () => void
    isCsvExportVisible: boolean
    csvExportTitle: string
    isExportingCsv: boolean
    onOpenFilter: () => void
    onExportCsv: () => void
}

/**
 * Title + filter/export actions for the History tab. Rendered as the populated
 * list's `ListHeaderComponent` and standalone in the loading/empty branches, so
 * the tab keeps its header in every state. Memoized because SectionList hands
 * the header a fresh element on every parent render.
 */
export const AccountHistoryTitleBar = memo(
    ({
        chainId,
        chainFilterOptions,
        onSelectChain,
        failedNetworkNames,
        unavailableNetworkNames,
        onRetryFailed,
        isCsvExportVisible,
        csvExportTitle,
        isExportingCsv,
        onOpenFilter,
        onExportCsv,
    }: AccountHistoryTitleBarProps) => {
        const styles = useStyles()
        const { t } = useLanguage()
        return (
            <PWView style={styles.headerContainer}>
                <PWView style={styles.titleBar}>
                    <PWView style={styles.titleBarTitleContainer}>
                        <PWText
                            variant='h4'
                            truncate
                        >
                            {t('asset_details.transaction_list.title')}
                        </PWText>
                    </PWView>
                    <PWView style={styles.titleBarButtonContainer}>
                        <PWButton
                            icon='sliders'
                            title={t('asset_details.transaction_list.filter')}
                            variant='helper'
                            style={styles.transparentButton}
                            paddingStyle='dense'
                            onPress={onOpenFilter}
                            testID='account_history_filter_button'
                        />
                        {isCsvExportVisible && (
                            <PWButton
                                icon='document-download'
                                title={csvExportTitle}
                                variant='helper'
                                paddingStyle='dense'
                                onPress={onExportCsv}
                                isLoading={isExportingCsv}
                                testID='account_history_export_csv_button'
                            />
                        )}
                    </PWView>
                </PWView>
                {chainFilterOptions.length > 0 ? (
                    <FilterSelection
                        options={chainFilterOptions}
                        selectedValue={chainId}
                        onSelect={onSelectChain}
                        contentContainerStyle={styles.chainFilter}
                        testID='history_network_filter'
                    />
                ) : (
                    chainId !== null && <ChainLabel chainId={chainId} />
                )}
                <HistoryFailedNotice
                    networkNames={failedNetworkNames}
                    isRetryable
                    onRetry={onRetryFailed}
                    style={styles.failedNotice}
                    testID='history_network_failed'
                />
                <HistoryFailedNotice
                    networkNames={unavailableNetworkNames}
                    isRetryable={false}
                    onRetry={onRetryFailed}
                    style={styles.failedNotice}
                    testID='history_network_unavailable'
                />
            </PWView>
        )
    },
)
