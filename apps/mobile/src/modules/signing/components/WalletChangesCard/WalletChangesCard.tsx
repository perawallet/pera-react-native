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
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { PWIcon, PWLoadingIndicator, PWText, PWView } from '@components/core'
import { PreferredAmount } from '@components/PreferredAmount'
import { useLanguage } from '@hooks/useLanguage'
import type { BalanceImpactItem } from '../BalanceImpactSummary'
import { NOTHING, type EmptySide } from './emptySide'
import { WalletChangeRow } from './WalletChangeRow'
import { useStyles } from './styles'
import { useWalletChangesCard } from './useWalletChangesCard'

export type WalletChangesCardProps = {
    /** Where the rows' assets are priced; unset prices them on the home chain. */
    scope?: ChainScope
    spend: readonly BalanceImpactItem[]
    receive: readonly BalanceImpactItem[]
    /** Shown in place of the rows while the changes are still being worked out. */
    isLoading?: boolean
    /** What an empty receive side says. */
    emptyReceive?: EmptySide
    /** What an empty spend side says: nothing, unless what leaves can't be read. */
    emptySpend?: EmptySide
    /** Something moves that the rows don't show, so no net change is given. */
    isPartial?: boolean
}

export const WalletChangesCard = ({
    scope,
    spend,
    receive,
    isLoading = false,
    emptyReceive = NOTHING,
    emptySpend = NOTHING,
    isPartial = false,
}: WalletChangesCardProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const { netChange, isNetNeutral } = useWalletChangesCard(
        spend,
        receive,
        isPartial,
    )

    const sideOf = ({
        items,
        label,
        testID,
        empty = NOTHING,
    }: {
        items: readonly BalanceImpactItem[]
        label: string
        testID: string
        empty?: EmptySide
    }) =>
        items.length === 0 ? (
            <WalletChangeRow
                label={label}
                empty={empty}
                testID={`${testID}_${empty.kind}`}
            />
        ) : (
            items.map(item => (
                <Fragment key={`${testID}-${item.assetId}`}>
                    <WalletChangeRow
                        label={label}
                        item={item}
                        scope={scope}
                        testID={`${testID}_${item.assetId}`}
                    />
                </Fragment>
            ))
        )

    if (isLoading) {
        return (
            <PWView
                style={[styles.card, styles.loading]}
                testID='review_wallet_changes_loading'
            >
                <PWLoadingIndicator size='sm' />
                <PWText style={styles.muted}>
                    {t('signing.review.analyzing')}
                </PWText>
            </PWView>
        )
    }

    return (
        <PWView
            style={styles.card}
            testID='review_wallet_changes'
        >
            <PWText
                variant='bodySemibold'
                style={styles.heading}
            >
                {t('signing.review.changes_title')}
            </PWText>
            {sideOf({
                items: spend,
                label: t('signing.review.you_send'),
                testID: 'review_wallet_send',
                empty: emptySpend,
            })}
            <PWView style={styles.arrow}>
                <PWIcon
                    name='arrow-down'
                    size='xs'
                    variant='secondary'
                />
            </PWView>
            {sideOf({
                items: receive,
                label: t('signing.review.you_receive'),
                testID: 'review_wallet_receive',
                empty: emptyReceive,
            })}
            {netChange && (
                <PWView
                    style={styles.net}
                    testID='review_wallet_net_change'
                >
                    <PWText style={styles.muted}>
                        {t('signing.review.net_change')}
                    </PWText>
                    {isNetNeutral ? (
                        <PWText variant='bodySemibold'>
                            {t('signing.review.net_change_same')}
                        </PWText>
                    ) : (
                        <PreferredAmount
                            value={netChange.abs()}
                            prefix={netChange.isNegative() ? '≈ −' : '≈ +'}
                            variant='bodySemibold'
                        />
                    )}
                </PWView>
            )}
            <PWView style={styles.note}>
                <PWIcon
                    name='info'
                    size='xs'
                    variant='secondary'
                    style={styles.noteIcon}
                />
                <PWText
                    variant='captionMedium'
                    weight={400}
                    style={styles.noteText}
                >
                    {t('signing.review.changes_note')}
                </PWText>
            </PWView>
        </PWView>
    )
}
