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

import React from 'react'
import type {
    PqeTransaction,
    PqeWalletWithBalances,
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
import {
    usePqEnterpriseWorkspaceScreen,
    type PqePendingApproval,
} from './usePqEnterpriseWorkspaceScreen'
import { useStyles } from './styles'

// ponytail: amounts on transfers carry no decimals; every asset this PoC moves is a 6-decimal Algorand one.
const TRANSFER_DECIMALS = 6

export const PqEnterpriseWorkspaceScreen = () => {
    const { t } = useLanguage()
    const styles = useStyles()
    const screen = usePqEnterpriseWorkspaceScreen()

    const transferSummary = (tx?: PqeTransaction) =>
        tx?.amount && tx.asset
            ? t('pq_enterprise.workspace.transfer_summary', {
                  amount: formatAssetAmount(
                      tx.amount,
                      TRANSFER_DECIMALS,
                      tx.asset,
                  ),
                  address: truncateAlgorandAddress(tx.destinationAddress ?? ''),
              })
            : t('pq_enterprise.workspace.transfer_unknown')

    const renderWallet = (wallet: PqeWalletWithBalances) => (
        <PWView
            key={wallet.id}
            style={styles.card}
        >
            <PWView style={styles.row}>
                <PWText variant='bodySemibold'>
                    {wallet.name ?? truncateAlgorandAddress(wallet.address)}
                </PWText>
                <PWChip
                    title={
                        wallet.mode === 'pq'
                            ? t('pq_enterprise.workspace.falcon_badge')
                            : wallet.mode
                    }
                    variant='positive'
                    paddingStyle='dense'
                />
            </PWView>
            <PWText
                variant='caption'
                style={styles.muted}
            >
                {wallet.network} · {wallet.status}
            </PWText>
            {wallet.balances.map(balance => (
                <PWText
                    key={balance.asset}
                    variant='h3'
                >
                    {formatAssetAmount(
                        balance.amount,
                        balance.decimals,
                        balance.asset,
                    )}
                </PWText>
            ))}
            {wallet.status === 'active' && (
                <PWButton
                    testID={`pq_enterprise_send_${wallet.id}`}
                    variant='secondary'
                    paddingStyle='dense'
                    icon='arrow-up'
                    title={t('pq_enterprise.workspace.send_button')}
                    onPress={() => screen.handleSend(wallet.id)}
                />
            )}
        </PWView>
    )

    const renderApproval = ({ approval, transaction }: PqePendingApproval) => (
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
                {t('pq_enterprise.workspace.expires', {
                    time: new Date(approval.expiresAt).toLocaleString(),
                })}
            </PWText>
            <PWView style={styles.row}>
                <PWButton
                    testID={`pq_enterprise_deny_${approval.id}`}
                    variant='destructiveLight'
                    paddingStyle='dense'
                    title={t('pq_enterprise.workspace.deny_button')}
                    isDisabled={screen.busyId !== undefined}
                    onPress={() =>
                        void screen.handleDecide(approval.id, 'deny')
                    }
                    style={styles.flex}
                />
                <PWButton
                    testID={`pq_enterprise_approve_${approval.id}`}
                    variant='primary'
                    paddingStyle='dense'
                    title={t('pq_enterprise.workspace.approve_button')}
                    isLoading={screen.busyId === approval.id}
                    isDisabled={screen.busyId !== undefined}
                    onPress={() =>
                        void screen.handleDecide(approval.id, 'approve')
                    }
                    style={styles.flex}
                />
            </PWView>
        </PWView>
    )

    const renderTransaction = (tx: PqeTransaction) => (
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
            {tx.txHash && (
                <PWText
                    variant='captionSmall'
                    style={styles.muted}
                >
                    {truncateAlgorandAddress(tx.txHash, 17)}
                </PWText>
            )}
            {tx.status === 'queued' && (
                <PWButton
                    testID={`pq_enterprise_submit_${tx.id}`}
                    variant='primary'
                    paddingStyle='dense'
                    title={t('pq_enterprise.workspace.submit_button')}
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
                title={t('pq_enterprise.workspace.title')}
                description={t('pq_enterprise.workspace.signed_in_as', {
                    name: screen.principalName,
                    host: screen.apiUrl,
                })}
            />
            {screen.isLoading && <PWLoadingIndicator />}

            <PWText
                variant='h4'
                style={styles.section}
            >
                {t('pq_enterprise.workspace.wallets_title')}
            </PWText>
            {!screen.isLoading && screen.wallets.length === 0 ? (
                <EmptyState
                    visual='accounts'
                    title={t('pq_enterprise.workspace.no_wallets_title')}
                    body={t('pq_enterprise.workspace.no_wallets_body')}
                    placement='inline'
                    action={{
                        label: t('pq_enterprise.workspace.create_wallet'),
                        onPress: () => void screen.handleCreateWallet(),
                        isLoading: screen.isCreatingWallet,
                    }}
                />
            ) : (
                screen.wallets.map(renderWallet)
            )}

            {screen.pendingApprovals.length > 0 && (
                <>
                    <PWText
                        variant='h4'
                        style={styles.section}
                    >
                        {t('pq_enterprise.workspace.approvals_title')}
                    </PWText>
                    {screen.pendingApprovals.map(renderApproval)}
                </>
            )}

            {screen.transactions.length > 0 && (
                <>
                    <PWText
                        variant='h4'
                        style={styles.section}
                    >
                        {t('pq_enterprise.workspace.transfers_title')}
                    </PWText>
                    {screen.transactions.map(renderTransaction)}
                </>
            )}

            <PWButton
                testID='pq_enterprise_disconnect_button'
                variant='errorLink'
                title={t('pq_enterprise.workspace.disconnect_button')}
                onPress={screen.handleDisconnect}
                style={styles.section}
            />
        </PWScreen>
    )
}
