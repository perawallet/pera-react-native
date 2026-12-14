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

import { PWSkeleton, PWText, PWView } from '@components/core'
import { useStyles } from './styles'
import {
    formatPercentage,
    type HistoryPeriod,
    type Maybe,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { Decimal } from 'decimal.js'
import { useSettings } from '@perawallet/wallet-core-settings'
import {
    type AccountHoldingSource,
    useAccountsAssetsBalanceHistoryQuery,
    usePortfolioHistoryQuery,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { MinimalAsset } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { AssetAmount } from '@components/AssetAmount'
import { LIST_MAX_PRECISION } from '@components/CurrencyAmount'
import { PreferredAmount } from '@components/PreferredAmount'
import { useLanguage } from '@hooks/useLanguage'
import {
    trendOfChange,
    useHistoryTrend,
    type PortfolioTrendDirection,
    type PriceTrendChange,
    type TrendMeasure,
} from '@hooks/usePortfolioTrend'

/** One asset held by one account on one chain. */
export type WealthTrendHolding = {
    account: WalletAccount
    assetId: string
    scope: ChainScope
}

export type WealthTrendProps = {
    period: HistoryPeriod
    /** A scrubbed chart point's value (its amount with `amountOf`): the trend then runs from the chart's start to it. */
    selectedValue?: Maybe<Decimal>
    /**
     * Set while the chart is hidden: the trend is this already-measured change and no history loads
     * (`null` shows nothing). Unset, the trend is measured over `period`'s history.
     */
    priceChange?: Nullable<PriceTrendChange>
} & (
    | {
          /** Trended as one summed series. */
          sources: AccountHoldingSource[]
          currencyScope: ChainScope
          /** The total shown beside the trend, in the preferred currency: the trend runs to it. */
          currentValue?: Nullable<Decimal>
          holding?: never
          amountOf?: never
          selectedAt?: never
      }
    | {
          holding: WealthTrendHolding
          /** Set: trends the amount held, in this asset's units, rather than its value. */
          amountOf?: MinimalAsset
          /** The scrubbed chart point's time: a holding's value trend runs to it. */
          selectedAt?: Maybe<Date>
          sources?: never
          currencyScope?: never
          currentValue?: never
      }
)

const NO_SOURCES: AccountHoldingSource[] = []

// A holding's value moves with what it receives and sends; its trend is the
// price move alone, so a deposit never reads as a gain.
const measureOf = (isHolding: boolean, isAmount: boolean): TrendMeasure => {
    if (isAmount) return 'amount'
    return isHolding ? 'holding-value' : 'value'
}

const SIGN_BY_DIRECTION: Record<PortfolioTrendDirection, string> = {
    up: '+',
    down: '-',
    flat: '',
}

// A move that rounds to nothing reads 0.00%; a zero start has no percentage to give.
const percentageTextOf = (
    direction: PortfolioTrendDirection,
    percentage: Decimal,
): Nullable<string> => {
    if (direction === 'flat') return formatPercentage(0)
    return percentage.isZero() ? null : formatPercentage(percentage.abs())
}

export const WealthTrend = (props: WealthTrendProps) => {
    const {
        period,
        holding,
        amountOf,
        selectedValue,
        selectedAt,
        priceChange,
    } = props
    const isMeasured = priceChange !== undefined
    const styles = useStyles()
    const { t } = useLanguage()
    const { privacyMode } = useSettings()

    // Both queries are called every render; the mode that isn't in use is gated off.
    const portfolioHistory = usePortfolioHistoryQuery(
        holding ? NO_SOURCES : props.sources,
        period,
        holding ? holding.scope : props.currencyScope,
        !holding && !isMeasured,
        props.currentValue ?? null,
    )
    const holdingHistory = useAccountsAssetsBalanceHistoryQuery(
        holding?.account ?? null,
        holding?.assetId ?? '',
        period,
        holding ? holding.scope : props.currencyScope,
        !!holding && !isMeasured,
    )
    const historyTrend = useHistoryTrend(
        holding ? holdingHistory : portfolioHistory,
        holding
            ? holdingHistory.isUnavailableOnNetwork
            : portfolioHistory.isPartial ||
                  portfolioHistory.isUnavailableOnNetwork,
        selectedValue,
        measureOf(!!holding, !!amountOf),
        selectedAt,
    )
    const {
        trendAbsolute,
        trendPercentage,
        trendDirection,
        hasNoTrend,
        isPending,
    } = isMeasured ? trendOfChange(priceChange) : historyTrend

    if (privacyMode) return null

    if (isPending) {
        return (
            <PWView
                testID='wealth_trend_loading'
                style={styles.loading}
            >
                <PWSkeleton style={styles.loadingBar} />
            </PWView>
        )
    }

    // The history reports no change when a chain is missing, failed or unpriced.
    if (hasNoTrend) return null

    const sign = SIGN_BY_DIRECTION[trendDirection]
    const percentageText = percentageTextOf(trendDirection, trendPercentage)
    const directionStyle = {
        up: styles.itemUp,
        down: styles.itemDown,
        flat: styles.itemFlat,
    }[trendDirection]

    return (
        <PWText
            testID='wealth_trend'
            variant='bodyLarge'
            weight={500}
            style={directionStyle}
            numberOfLines={1}
        >
            {/* Rounded like the direction, so a move under the last place can't hit the floor and print "< $0.01". */}
            {amountOf && holding ? (
                <AssetAmount
                    isInline
                    prefix={sign}
                    asset={amountOf}
                    chainId={holding.scope.chainId}
                    value={trendAbsolute
                        .abs()
                        .toDecimalPlaces(LIST_MAX_PRECISION)}
                    density='list'
                    variant='bodyLarge'
                    weight={500}
                    style={directionStyle}
                />
            ) : (
                <PreferredAmount
                    isInline
                    prefix={sign}
                    value={trendAbsolute.abs().toDecimalPlaces(2)}
                    density='compact'
                    variant='bodyLarge'
                    weight={500}
                    style={directionStyle}
                />
            )}
            {percentageText && ` (${sign}${percentageText})`}
            {/* A summed series moves with every receive and send, which the label owns up to. */}
            {!holding && (
                <PWText style={styles.label}>
                    {` · ${t('common.wealth_chart.balance_change_label')}`}
                </PWText>
            )}
        </PWText>
    )
}
