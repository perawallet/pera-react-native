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

import { useMemo } from 'react'
import { Decimal } from 'decimal.js'
import {
    percentChange,
    type HistoryPeriod,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    type AssetPriceHistoryItem,
    useAssetPriceHistoryQuery,
    useAssetPricesQuery,
} from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useAssetListFiatConverter } from '@modules/assets/hooks/useAssetListFiatConverter'

type UsePriceTrendParams = {
    assetId: string
    period: HistoryPeriod
    selectedDataPoint?: Nullable<AssetPriceHistoryItem>
    scope: ChainScope
    /**
     * False when the chart, and so its period selector, is hidden: the trend
     * is then the stored 24h change Home shows, since a period the user can't
     * see would read as a day.
     */
    isPeriodShown?: boolean
}

type UsePriceTrendResult = {
    changePercentage: Decimal
    /** In `displayCurrency`; null while its rate is unknown. */
    changeValue: Nullable<Decimal>
    /** The price header's currency: the fallback one on a native coin's own page when it is the preferred currency. */
    displayCurrency: string
    isPositive: boolean
    /**
     * True when there is nothing truthful to show: the price fetch is
     * offline-paused, failed or settled with no data (fresh or persisted), the
     * active network has no Pera backend at all, or, with the chart hidden, no
     * 24h change is stored. Rendering would fake a 0.00% trend.
     */
    isHidden: boolean
}

export const usePriceTrend = ({
    assetId,
    period,
    selectedDataPoint,
    scope,
    isPeriodShown = true,
}: UsePriceTrendParams): UsePriceTrendResult => {
    const {
        data: chartData,
        isPaused,
        isError,
        isSuccess,
        isUnavailableOnNetwork,
    } = useAssetPriceHistoryQuery(scope, assetId, period)
    const { data: storedPrices } = useAssetPricesQuery(
        scope,
        [assetId],
        !isPeriodShown,
    )
    const storedPrice = storedPrices.get(assetId)
    const convertFiat = useAssetListFiatConverter()

    const [changePercentage, usdChangeValue] = useMemo(() => {
        if (!isPeriodShown) {
            // Rounded as Home rounds it, so a move Home shows as a flat 0.00% is flat here too.
            const percent =
                storedPrice?.usdChange24hPercent?.toDecimalPlaces(2) ??
                new Decimal(0)
            const price = storedPrice?.usdPrice ?? new Decimal(0)
            const ratio = percent.div(100).plus(1)
            const dayAgo = ratio.isZero() ? price : price.div(ratio)
            return [percent, price.minus(dayAgo)]
        }

        const dataPoints = chartData?.map(p => p.usdPrice) ?? []

        const firstDp = dataPoints.at(0) ?? new Decimal(0)
        const lastDp =
            selectedDataPoint?.usdPrice ?? dataPoints.at(-1) ?? new Decimal(0)

        return [percentChange(firstDp, lastDp), lastDp.minus(firstDp)]
    }, [isPeriodShown, storedPrice, chartData, selectedDataPoint])

    const isPositive = changePercentage.greaterThanOrEqualTo(new Decimal(0))
    // Unavailable is permanent, not a connectivity blip — hide unconditionally
    // rather than showing a trend against stale data from a different network.
    const isHidden = isPeriodShown
        ? isUnavailableOnNetwork ||
          (!chartData?.length && (isPaused || isError || isSuccess))
        : !storedPrice?.usdChange24hPercent

    const { value: changeValue, displayCurrency } = convertFiat(
        { chainId: scope.chainId, assetId },
        usdChangeValue,
        new Decimal(1),
    )

    return {
        changePercentage,
        changeValue,
        displayCurrency,
        isPositive,
        isHidden,
    }
}
