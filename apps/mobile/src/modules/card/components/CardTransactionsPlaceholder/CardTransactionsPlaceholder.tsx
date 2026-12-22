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

import { PWLoadingIndicator } from '@components/core'
import { EmptyState, type EmptyStateProps } from '@components/EmptyState'
import { OfflineTolerantView } from '@components/OfflineTolerantView'
import { useLanguage } from '@hooks/useLanguage'
import type { CardTransactionsLoadState } from '../../hooks/useRecentCardTransactions'

type CardTransactionsPlaceholderProps = {
    loadState: CardTransactionsLoadState
    placement: EmptyStateProps['placement']
}

/** What a transaction list shows while it has no row: why, or that it is empty. */
export const CardTransactionsPlaceholder = ({
    loadState,
    placement,
}: CardTransactionsPlaceholderProps) => {
    const { t } = useLanguage()

    if (loadState.isLoading) return <PWLoadingIndicator />

    return (
        <OfflineTolerantView
            isOffline={loadState.isOffline}
            isError={loadState.isError}
            errorBody={t('peraCard.transactions.error_title')}
            onRetry={loadState.onRetry}
            isRetrying={loadState.isRetrying}
            offlineTestID='card_transactions_offline'
            errorTestID='card_transactions_error'
        >
            <EmptyState
                visual='cardTransactions'
                placement={placement}
                title={t('peraCard.account.transactions_empty_title')}
                body={t('peraCard.account.transactions_empty')}
            />
        </OfflineTolerantView>
    )
}
