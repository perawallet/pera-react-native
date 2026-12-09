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

import { useTheme } from '@rneui/themed'
import { formatDatetime } from '@perawallet/wallet-core-shared'
import {
    UIButton,
    UIEmptyState,
    UIListRow,
    UISkeleton,
    UIScreen,
    UIText,
} from '@components/core'
import { useT } from '../../../../i18n'
import { ActivityFeeds } from '../../components/ActivityFeeds'
import { signedActivityAmountOf } from '../../utils/formatActivityAmount'
import { useTransactionDetailScreen } from './useTransactionDetailScreen'

const COUNTERPARTY_LABEL = {
    in: 'transaction.from',
    out: 'transaction.to',
    self: 'transaction.to',
} as const

export const TransactionDetailScreen = () => {
    const t = useT()
    const { theme } = useTheme()
    const { row, isLoading, feeds, openExplorer, goBack } =
        useTransactionDetailScreen()
    const title = row ? t(row.title.key, row.title.params ?? {}) : ''

    const renderBody = () => {
        if (isLoading) {
            return (
                <UISkeleton
                    width='60%'
                    height={theme.controlHeight.md}
                />
            )
        }
        if (!row) {
            return (
                <UIEmptyState
                    icon='info'
                    title={t('transaction.not_found')}
                />
            )
        }
        return (
            <>
                <UIText variant='title'>
                    {signedActivityAmountOf(row, { isExact: true }) ?? title}
                </UIText>
                <UIText color='textSecondary'>{title}</UIText>
                <UIListRow
                    title={t('transaction.status')}
                    value={t(`activity.status.${row.status}`)}
                />
                {row.timestamp ? (
                    <UIListRow
                        title={t('transaction.date')}
                        value={formatDatetime(
                            row.timestamp,
                            undefined,
                            'medium',
                        )}
                    />
                ) : null}
                {row.counterparty ? (
                    <UIListRow
                        title={t(COUNTERPARTY_LABEL[row.direction])}
                        subtitle={row.counterparty}
                    />
                ) : null}
                <UIListRow
                    title={t('transaction.id')}
                    subtitle={row.txId}
                />
            </>
        )
    }

    return (
        <UIScreen
            title={t('transaction.title')}
            onBack={goBack}
            backLabel={t('common.back')}
            isScrollable
            footer={
                openExplorer ? (
                    <UIButton
                        variant='secondary'
                        icon='external-link'
                        title={t('transaction.view_on_explorer')}
                        onPress={openExplorer}
                        testID='transaction-explorer'
                    />
                ) : null
            }
        >
            <ActivityFeeds feeds={feeds} />
            {renderBody()}
        </UIScreen>
    )
}
