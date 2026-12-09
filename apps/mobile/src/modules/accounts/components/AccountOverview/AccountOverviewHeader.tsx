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

import { useCallback } from 'react'
import {
    PWBadge,
    PWLoadingIndicator,
    PWText,
    PWTouchableOpacity,
    PWView,
} from '@components/core'
import { WealthChart } from '@components/WealthChart'
import { ButtonPanel } from '../ButtonPanel'
import { useStyles } from './styles'
import { WealthTrend } from '@components/WealthTrend'
import { ChartPeriodSelection } from '@components/ChartPeriodSelection'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

import { useLanguage } from '@hooks/useLanguage'
import { NoFundsButtonPanel } from '../NoFundsButtonPanel'
import { WatchAccountButtonPanel } from '../WatchAccountButtonPanel'
import { TotalWithSecondaryCrypto } from '@components/TotalWithSecondaryCrypto'
import { ChainUnavailableNotice } from '@components/ChainNotice'
import { ExpandablePanel } from '@components/ExpandablePanel'
import { useAccountOverviewHeader } from './useAccountOverviewHeader'
import { AccountOverviewHeaderSkeleton } from './AccountOverviewHeaderSkeleton'
import { getContainerTestProps } from '@utils/test-id-helper'

export type AccountOverviewHeaderProps = {
    account: WalletAccount
    chartVisible: boolean
    isLoading: boolean
}

export const AccountOverviewHeader = ({
    account,
    chartVisible,
    isLoading,
}: AccountOverviewHeaderProps) => {
    const styles = useStyles()
    const { t } = useLanguage()
    const {
        availability,
        chainName,
        chartSources,
        currencyScope,
        portfolioPreferredValue,
        chartEndValue,
        portfolioUsdValue,
        hasFiatTotal,
        isPending,
        period,
        trendPeriod,
        setPeriod,
        selectedPoint,
        hasBalance,
        isBalanceComplete,
        canSign,
        isCustodied,
        togglePrivacyMode,
        handleChartSelectionChange,
    } = useAccountOverviewHeader(account, chartVisible)
    const isChartShown = chartVisible

    // While loading we always render the primary layout underneath so its mount
    // animations (ExpandablePanel, LineChart) run hidden by the opaque skeleton
    // overlay. By the time the overlay unmounts, everything below is settled.
    const showPrimary = hasBalance || isLoading

    const renderContent = useCallback(() => {
        if (!availability.isAvailable) {
            return (
                <ChainUnavailableNotice
                    chainName={chainName}
                    style={styles.chainNotice}
                    testID='account_chain_unavailable'
                />
            )
        }

        if (showPrimary) {
            return (
                <>
                    <PWTouchableOpacity
                        testID='account_portfolio'
                        onPress={togglePrivacyMode}
                        style={styles.valueBarContainer}
                    >
                        <PWView style={styles.valueBar}>
                            {hasFiatTotal ? (
                                <TotalWithSecondaryCrypto
                                    testID='portfolio_primary_value'
                                    variant='h1'
                                    usdValue={portfolioUsdValue}
                                    preferredValue={portfolioPreferredValue}
                                    selectedValue={
                                        selectedPoint?.preferredValue
                                    }
                                    isLoading={isPending}
                                />
                            ) : (
                                // Test funds aren't money: no fiat total, just
                                // the tier.
                                <PWBadge
                                    variant='testnet'
                                    value={t('common.network_label.testnet')}
                                />
                            )}
                            {/* The total is still settling while held assets
                                enrich or a chain waits for its first read
                                since launch — show a spinner rather than
                                implying the shown balance is final. */}
                            {!isPending &&
                                !selectedPoint &&
                                !isBalanceComplete && (
                                    <PWLoadingIndicator
                                        size='sm'
                                        style={styles.balanceSpinner}
                                    />
                                )}
                        </PWView>
                        <PWView style={styles.secondaryValueBar}>
                            {hasFiatTotal && (
                                <WealthTrend
                                    sources={chartSources}
                                    currencyScope={currencyScope}
                                    period={trendPeriod}
                                    currentValue={chartEndValue}
                                    selectedValue={
                                        selectedPoint?.preferredValue
                                    }
                                />
                            )}
                        </PWView>
                    </PWTouchableOpacity>

                    <ExpandablePanel isExpanded={isChartShown}>
                        <PWView style={styles.chartContainer}>
                            <WealthChart
                                sources={chartSources}
                                currencyScope={currencyScope}
                                period={period}
                                onSelectionChanged={handleChartSelectionChange}
                                enabled={isChartShown}
                                currentValue={chartEndValue}
                            />
                            <ChartPeriodSelection
                                value={period}
                                onChange={setPeriod}
                            />
                        </PWView>
                    </ExpandablePanel>

                    {canSign || isCustodied ? (
                        <ButtonPanel />
                    ) : (
                        <WatchAccountButtonPanel />
                    )}
                </>
            )
        }

        if (!canSign && !isCustodied) {
            return <WatchAccountButtonPanel />
        }

        return (
            <>
                <PWView style={styles.noBalanceContainer}>
                    <PWText
                        variant='body'
                        style={styles.noBalanceWelcomeText}
                    >
                        {t('account_details.no_balance.welcome')}
                    </PWText>
                    <PWText
                        variant='h1'
                        style={styles.centeredText}
                    >
                        {t('account_details.no_balance.get_started')}
                    </PWText>
                </PWView>
                {/* There is no Buy for a custodied wallet, and its approvals stay one tap away. */}
                {isCustodied ? <ButtonPanel /> : <NoFundsButtonPanel />}
            </>
        )
    }, [
        showPrimary,
        canSign,
        isCustodied,
        togglePrivacyMode,
        styles,
        selectedPoint,
        portfolioPreferredValue,
        chartEndValue,
        portfolioUsdValue,
        hasFiatTotal,
        isPending,
        isBalanceComplete,
        period,
        trendPeriod,
        isChartShown,
        chartSources,
        currencyScope,
        handleChartSelectionChange,
        setPeriod,
        t,
        availability,
        chainName,
    ])

    const useLoadingHeight = isLoading && isChartShown

    return (
        <PWView
            style={useLoadingHeight ? styles.headerContainerLoading : undefined}
        >
            {renderContent()}

            {isLoading && (
                <PWView
                    style={styles.skeletonOverlay}
                    {...getContainerTestProps('account_overview_skeleton')}
                >
                    <AccountOverviewHeaderSkeleton
                        chartVisible={isChartShown}
                    />
                </PWView>
            )}
        </PWView>
    )
}
