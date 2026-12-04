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

import type {
    PqePendingTransfer,
    PqeTransaction,
} from '@perawallet/wallet-core-pq-enterprise'
import { truncateAlgorandAddress } from '@perawallet/wallet-core-shared'
import {
    PWButton,
    PWChip,
    PWLoadingIndicator,
    PWScreen,
    PWText,
    PWView,
} from '@components/core'
import { EmptyState } from '@components/EmptyState'
import { ScreenHeader } from '@components/ScreenHeader'
import { useLanguage } from '@hooks/useLanguage'
import { formatAssetAmount, statusChipVariant } from '../../utils/assets'
import { usePqEnterpriseApprovalsScreen } from './usePqEnterpriseApprovalsScreen'
import { useStyles } from './styles'

// ponytail: transfers carry no decimals; every asset this PoC moves is a 6-decimal Algorand one.
const TRANSFER_DECIMALS = 6

export const PqEnterpriseApprovalsScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const screen = usePqEnterpriseApprovalsScreen()

    const transferSummary = (tx: PqeTransaction) =>
        tx.amount && tx.asset
            ? t('pq_enterprise.approvals.transfer_summary', {
                  amount: formatAssetAmount(
                      tx.amount,
                      TRANSFER_DECIMALS,
                      tx.asset,
                  ),
                  address: truncateAlgorandAddress(tx.destinationAddress ?? ''),
              })
            : t('pq_enterprise.approvals.transfer_unknown')

    const renderPending = (pendingTransfer: PqePendingTransfer) => {
        const { approval, transaction } = pendingTransfer
        return (
            <PWView
                key={approval.id}
                style={styles.card}
            >
                <PWText variant='bodySemibold'>
                    {transferSummary(transaction)}
                </PWText>
                <PWText
                    variant='caption'
                    style={styles.muted}
                >
                    {t('pq_enterprise.approvals.expires', {
                        time: new Date(approval.expiresAt).toLocaleString(),
                    })}
                </PWText>
                <PWView style={styles.row}>
                    <PWButton
                        testID={`pq_enterprise_deny_${approval.id}`}
                        variant='destructiveLight'
                        paddingStyle='dense'
                        title={t('pq_enterprise.approvals.deny_button')}
                        isDisabled={screen.busyId !== undefined}
                        onPress={() =>
                            void screen.handleDecide(pendingTransfer, 'deny')
                        }
                        style={styles.flex}
                    />
                    <PWButton
                        testID={`pq_enterprise_approve_${approval.id}`}
                        variant='primary'
                        paddingStyle='dense'
                        title={t('pq_enterprise.approvals.approve_button')}
                        isLoading={screen.busyId === approval.id}
                        isDisabled={screen.busyId !== undefined}
                        onPress={() =>
                            void screen.handleDecide(pendingTransfer, 'approve')
                        }
                        style={styles.flex}
                    />
                </PWView>
            </PWView>
        )
    }

    const renderTransfer = (tx: PqeTransaction) => (
        <PWView
            key={tx.id}
            style={styles.card}
        >
            <PWView style={styles.row}>
                <PWText
                    variant='body'
                    style={styles.flex}
                >
                    {transferSummary(tx)}
                </PWText>
                <PWChip
                    title={tx.status}
                    variant={statusChipVariant(tx.status)}
                    paddingStyle='dense'
                />
            </PWView>
            {tx.status === 'queued' && (
                <PWButton
                    testID={`pq_enterprise_submit_${tx.id}`}
                    variant='primary'
                    paddingStyle='dense'
                    title={t('pq_enterprise.approvals.submit_button')}
                    isLoading={screen.busyId === tx.id}
                    isDisabled={screen.busyId !== undefined}
                    onPress={() => void screen.handleSubmit(tx.id)}
                />
            )}
        </PWView>
    )

    return (
        <PWScreen>
            <ScreenHeader
                title={t('pq_enterprise.approvals.title')}
                description={screen.accountName}
            />
            {screen.isLoading && <PWLoadingIndicator />}
            {screen.pending.length > 0 && (
                <>
                    <PWText
                        variant='h4'
                        style={styles.section}
                    >
                        {t('pq_enterprise.approvals.pending_section')}
                    </PWText>
                    {screen.pending.map(renderPending)}
                </>
            )}
            <PWText
                variant='h4'
                style={styles.section}
            >
                {t('pq_enterprise.approvals.transfers_section')}
            </PWText>
            {!screen.isLoading && screen.transfers.length === 0 ? (
                <EmptyState
                    visual='transactions'
                    placement='inline'
                    title={t('pq_enterprise.approvals.empty_title')}
                    body={t('pq_enterprise.approvals.empty_body')}
                />
            ) : (
                screen.transfers.map(renderTransfer)
            )}
        </PWScreen>
    )
}
