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

import { useCallback, useMemo, useState } from 'react'
import { Decimal } from 'decimal.js'
import {
    type AccountAssetBalanceHistoryItem,
    type AssetWithAccountBalance,
    useAccountAssetBalanceQuery,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    PeraAssetVerificationTier,
    type PeraAsset,
    useAssetMarketDataQuery,
    useAssetPricesQuery,
} from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { usePreferences, useSettings } from '@perawallet/wallet-core-settings'
import type {
    HistoryPeriod,
    Maybe,
    Nullable,
} from '@perawallet/wallet-core-shared'
import { usePreferredAmount } from '@components/PreferredAmount'
import type { PriceTrendChange } from '@hooks/usePortfolioTrend'
import { UserPreferences } from '@constants/user-preferences'
import { useCapability } from '@hooks/useCapability'
import { useChartInteraction } from '@hooks/useChartInteraction'
import { useClipboard } from '@hooks/useClipboard'
import { useLanguage } from '@hooks/useLanguage'
import { unvettedTierOf } from '@modules/assets/utils/verification'

export type UseAssetHoldingsParams = {
    account: WalletAccount
    asset: PeraAsset
    scope: ChainScope
}

export type UseAssetHoldingsResult = {
    assetHolding: Nullable<AssetWithAccountBalance>
    /** Display units; 0 when the account doesn't hold the asset. */
    holdingAmount: Decimal
    /** Display units; the scrubbed point's amount while scrubbing, else the holding. */
    tokenAmount: Decimal
    /** False once the price lookup has settled with no rate: the header shows the token amount, with no toggle. */
    isPriced: boolean
    /** The header shows the preferred-currency value rather than the token amount. */
    isValueShown: boolean
    toggleAmount: () => void
    amountHint: string
    /** The chain has balance history and the token has market data; false leaves out the chart and its period selector. */
    hasChart: boolean
    /** `hasChart` and the global chart preference is on. */
    isChartShown: boolean
    period: HistoryPeriod
    /** The change line's period: the chart's while it's shown; with no chart there is none to follow, so the last 24 hours. */
    trendPeriod: HistoryPeriod
    /** Set while the chart is hidden and the value is shown: the holding's move from its stored 24h price change, so no history loads (`null` when none is stored). */
    priceChange: Maybe<PriceTrendChange>
    setPeriod: (period: HistoryPeriod) => void
    selectedPoint: Nullable<AccountAssetBalanceHistoryItem>
    setSelectedPoint: (point: Nullable<AccountAssetBalanceHistoryItem>) => void
    canCopyAmount: boolean
    handleCopyAmount: () => void
    /** Set for a token Pera flags suspicious, on a chain where anyone can send one unasked; an opt-in chain shows the tier in its own verification section. */
    tokenWarning: Nullable<{ title: string; body: string }>
}

export const useAssetHoldings = ({
    account,
    asset,
    scope,
}: UseAssetHoldingsParams): UseAssetHoldingsResult => {
    const { copyToClipboard } = useClipboard()
    const { t } = useLanguage()
    const { privacyMode } = useSettings()
    const { period, setPeriod, selectedPoint, setSelectedPoint } =
        useChartInteraction<AccountAssetBalanceHistoryItem>()

    const hasBalanceHistory = useCapability({
        chain: { chainId: scope.chainId, capability: 'balanceHistory' },
    })
    const { hasNoMarketData } = useAssetMarketDataQuery(scope, asset.assetId)
    const hasChart = hasBalanceHistory && !hasNoMarketData
    const { getPreference } = usePreferences()
    const isChartShown =
        hasChart && !!getPreference(UserPreferences.chartVisible)
    const trendPeriod = isChartShown ? period : 'one-day'

    const { data: assetHolding } = useAccountAssetBalanceQuery(
        account,
        asset.assetId,
        scope,
    )
    const holdingAmount = useMemo(
        () => assetHolding?.amount ?? new Decimal(0),
        [assetHolding],
    )
    const tokenAmount = selectedPoint?.amount ?? holdingAmount

    const { convertedValue, isPending } = usePreferredAmount(
        holdingAmount,
        asset.assetId,
        undefined,
        undefined,
        scope,
    )
    const isPriced = isPending || convertedValue !== null
    const [prefersValue, setPrefersValue] = useState(true)
    const isValueShown = isPriced && prefersValue

    const isMeasured = !isChartShown && isValueShown
    const { data: storedPrices } = useAssetPricesQuery(
        scope,
        [asset.assetId],
        isMeasured,
    )
    const storedPercent = storedPrices.get(asset.assetId)?.usdChange24hPercent
    const priceChange = useMemo(() => {
        if (!isMeasured) return undefined
        // Rounded as Home's asset rows round it.
        const percent = storedPercent?.toDecimalPlaces(2)
        if (!percent || !convertedValue || percent.lessThanOrEqualTo(-100)) {
            return null
        }
        return {
            absolute: convertedValue.times(percent).div(percent.plus(100)),
            percentage: percent,
        }
    }, [isMeasured, storedPercent, convertedValue])
    const toggleAmount = useCallback(
        () => setPrefersValue(current => !current),
        [],
    )

    // The balance shows a rounded figure (6 dp at most), so a long-press copies the
    // full-precision amount. Privacy mode disables it: the copy would reveal the balance.
    const handleCopyAmount = useCallback(() => {
        if (privacyMode) return
        const fullAmount = tokenAmount.toFixed()
        const label = `${fullAmount} ${asset.unitName ?? ''}`.trim()
        void copyToClipboard(fullAmount, { body: label })
    }, [tokenAmount, asset.unitName, copyToClipboard, privacyMode])

    const isSuspicious =
        unvettedTierOf(asset, scope.chainId) ===
        PeraAssetVerificationTier.suspicious
    const tokenWarning = useMemo(() => {
        if (!isSuspicious) return null
        return {
            title: t('asset_details.token_warning.suspicious_title'),
            body: t('asset_details.token_warning.body'),
        }
    }, [isSuspicious, t])

    return {
        assetHolding,
        holdingAmount,
        tokenAmount,
        isPriced,
        isValueShown,
        toggleAmount,
        amountHint: [
            isPriced && t('asset_details.toggle_amount_hint'),
            !privacyMode && t('asset_details.copy_full_amount_hint'),
        ]
            .filter(Boolean)
            .join('. '),
        hasChart,
        isChartShown,
        period,
        trendPeriod,
        priceChange,
        setPeriod,
        selectedPoint,
        setSelectedPoint,
        canCopyAmount: !privacyMode,
        handleCopyAmount,
        tokenWarning,
    }
}
