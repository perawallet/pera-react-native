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

import { useCallback, useEffect, useMemo } from 'react'
import { Decimal } from 'decimal.js'
import {
    accountValueKey,
    addressOn,
    type AccountHoldingSource,
    type PortfolioValueHistoryItem,
    useAccountHoldingSources,
    useAccountSummaryQuery,
    useAccountValueTotalsQuery,
    useAllAccounts,
    useCanSignOnAnyChain,
    useFailedFirstReadChainIds,
    type WalletAccount,
    useAccountScope,
    priceChange24hOf,
} from '@perawallet/wallet-core-accounts'
import { useIsSyncCatchingUp } from '@perawallet/wallet-core-background'
import {
    countsTowardFiatTotals,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { chainDisplayNameOf } from '@perawallet/wallet-core-chain-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    useChainAvailability,
    type ChainAvailability,
} from '@hooks/useChainAvailability'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { useSettings } from '@perawallet/wallet-core-settings'
import { useChartInteraction } from '@hooks/useChartInteraction'
import { useHomeChainScope } from '@hooks/useHomeChainScope'
import { chartEndValueOf } from '@modules/accounts/utils/chartEndValue'
import {
    preferredPriceChangeOf,
    type PriceTrendChange,
} from '@hooks/usePortfolioTrend'
import type {
    HistoryPeriod,
    Maybe,
    Nullable,
    Optional,
} from '@perawallet/wallet-core-shared'
import { accountFunnel } from '@utils/accountFunnel'

export type UseAccountOverviewHeaderResult = {
    /** Unavailable: the header shows a notice instead of balances and actions. */
    availability: ChainAvailability
    /** Undefined for a chain this build doesn't register. */
    chainName: Optional<string>
    /** The sources the total counts; the chart sums exactly these. */
    chartSources: AccountHoldingSource[]
    /** Converts the total and the chart alike. */
    currencyScope: ChainScope
    /**
     * Across every chain the account is on, leaving out holdings that don't
     * count toward a fiat total (test networks). `null` while any counted value
     * or the preferred-currency rate is unknown — renders as a placeholder, not 0.
     */
    portfolioPreferredValue: Nullable<Decimal>
    /** What the chart and its trend end on, stamped now: the total once it has settled, `null` before then or with no fiat total. */
    chartEndValue: Nullable<Decimal>
    /** The same total in USD (display units). */
    portfolioUsdValue: Nullable<Decimal>
    /** False when every chain the account is on is a test network: there's no fiat total to show. */
    hasFiatTotal: boolean
    /** False while held assets are still enriching — the total is still settling. */
    isBalanceComplete: boolean
    isPending: boolean
    period: HistoryPeriod
    /** The change line's period: the chart's while it's shown; with no chart there is none to follow, so the last 24 hours. */
    trendPeriod: HistoryPeriod
    /** The change line while the chart is hidden: the 24h price move of the counted holdings, so no history loads. `undefined` while the chart is shown. */
    priceChange: Maybe<PriceTrendChange>
    setPeriod: (period: HistoryPeriod) => void
    selectedPoint: Nullable<PortfolioValueHistoryItem>
    hasBalance: boolean
    canSign: boolean
    togglePrivacyMode: () => void
    handleChartSelectionChange: (
        selected: Nullable<PortfolioValueHistoryItem>,
    ) => void
}

export const useAccountOverviewHeader = (
    account: WalletAccount,
    isChartShown: boolean,
): UseAccountOverviewHeaderResult => {
    const scope = useAccountScope(account, useHomeChainScope().chainId)
    const availability = useChainAvailability(scope.chainId)
    const sources = useAccountHoldingSources(account)
    // Test-network holdings never count as money, so they stay out of the total.
    const countedSources = useMemo(
        () =>
            sources.filter(source =>
                countsTowardFiatTotals(getProvider().chains, source.scope),
            ),
        [sources],
    )
    const failedFirstReadChainIds = useFailedFirstReadChainIds(countedSources)
    const countedScopes = useMemo(
        () => countedSources.map(source => source.scope),
        [countedSources],
    )
    // After launch, a return to the app, a reconnect or a settled send, the
    // affected chains are re-read a couple at a time, and the total is stale
    // until each one lands.
    const isCatchingUp = useIsSyncCatchingUp(countedScopes)
    const hasFiatTotal = countedSources.length > 0
    // An all-test-network account has no fiat total, but still charts its holdings.
    const chartSources = hasFiatTotal ? countedSources : sources
    const chainName = chainDisplayNameOf(scope.chainId)
    const currencyScope = useHomeChainScope()
    const { usdToPreferred } = useCurrency(currencyScope)
    const canSign = useCanSignOnAnyChain(account)
    // Cheap SQL aggregates — no full-holdings materialization for the header.
    const { nativeAmount, isComplete } = useAccountSummaryQuery(
        addressOn(account, scope),
        scope,
    )
    const valuedAccounts = useMemo(() => [account], [account])
    const { accountValueTotals, isPending } = useAccountValueTotalsQuery(
        valuedAccounts,
        currencyScope,
        availability.isAvailable,
    )
    // Summed over the chains the list reads, not every chain the account has
    // an entry on. One unknown value, a failed read's placeholder zero
    // included, makes the total unknown.
    const portfolioFiatValue = useMemo(
        () =>
            countedSources.reduce<Nullable<Decimal>>((total, source) => {
                const read =
                    accountValueTotals.get(
                        accountValueKey(source.scope.chainId, source.address),
                    )?.fiatValue ?? null
                const fiatValue =
                    read?.isZero() &&
                    failedFirstReadChainIds.has(source.scope.chainId)
                        ? null
                        : read
                return total === null || fiatValue === null
                    ? null
                    : total.plus(fiatValue)
            }, new Decimal(0)),
        [countedSources, accountValueTotals, failedFirstReadChainIds],
    )
    const allAccounts = useAllAccounts()
    // The account's first chain is the first source (registry order), and keeps
    // today's native-balance test; any other chain counts once it holds value.
    const isEmptyOnOtherChains = sources.slice(1).every(source => {
        const nativeValue = accountValueTotals.get(
            accountValueKey(source.scope.chainId, source.address),
        )?.nativeValue
        return nativeValue !== null && (nativeValue?.isZero() ?? true)
    })
    // A test network's faucet does not fund a wallet.
    const fundedChainId = canSign
        ? countedSources.find(source =>
              accountValueTotals
                  .get(accountValueKey(source.scope.chainId, source.address))
                  ?.nativeValue?.gt(0),
          )?.scope.chainId
        : undefined
    useEffect(() => {
        if (fundedChainId) accountFunnel.balanceSeen(fundedChainId)
    }, [fundedChainId])
    // Show the "get started" empty state only for a lone account with nothing
    // on any chain (a brand-new wallet). Any funded account, or any account in a
    // multi-account wallet, shows its balance (even 0) — gated on data, not value.
    const isOnlyEmptyAccount =
        allAccounts.length <= 1 && nativeAmount.isZero() && isEmptyOnOtherChains
    const portfolioPreferredValue = useMemo(
        () => usdToPreferred(portfolioFiatValue),
        [usdToPreferred, portfolioFiatValue],
    )

    const { period, setPeriod, selectedPoint, setSelectedPoint } =
        useChartInteraction<PortfolioValueHistoryItem>()

    const trendPeriod = isChartShown ? period : 'one-day'

    const priceChange = useMemo(() => {
        if (isChartShown) return undefined
        let change = new Decimal(0)
        let valueNow = new Decimal(0)
        for (const source of countedSources) {
            const totals = accountValueTotals.get(
                accountValueKey(source.scope.chainId, source.address),
            )
            if (!totals) continue
            change = change.plus(totals.usdChange24h)
            valueNow = valueNow.plus(totals.usdValueWithChange24h)
        }
        return preferredPriceChangeOf(
            priceChange24hOf(change, valueNow),
            usdToPreferred,
        )
    }, [isChartShown, countedSources, accountValueTotals, usdToPreferred])

    const { privacyMode, setPrivacyMode } = useSettings()
    const togglePrivacyMode = useCallback(() => {
        setPrivacyMode(!privacyMode)
    }, [privacyMode, setPrivacyMode])

    // Selection only drives the displayed value and date. Locking the list and
    // pager used to hang off it too, but that flipped state three levels up and
    // re-rendered every tab at each end of a scrub — seconds of stall on a large
    // account. The chart's gesture now blocks its ancestors natively instead.
    const handleChartSelectionChange = useCallback(
        (selected: Nullable<PortfolioValueHistoryItem>) => {
            setSelectedPoint(selected)
        },
        [setSelectedPoint],
    )

    return {
        availability,
        chainName,
        chartSources,
        currencyScope,
        portfolioPreferredValue,
        chartEndValue: chartEndValueOf({
            total: portfolioPreferredValue,
            hasFiatTotal,
            isPending,
        }),
        portfolioUsdValue: portfolioFiatValue,
        hasFiatTotal,
        isBalanceComplete: isComplete && !isCatchingUp,
        isPending,
        period,
        trendPeriod,
        priceChange,
        setPeriod,
        selectedPoint,
        // Drives the balance-vs-"get started" layout. True for any funded
        // account and for every account in a multi-account wallet; false only
        // for a lone, empty (0-ALGO) account.
        hasBalance: !isOnlyEmptyAccount,
        canSign,
        togglePrivacyMode,
        handleChartSelectionChange,
    }
}
