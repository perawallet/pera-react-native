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
import type { Decimal } from 'decimal.js'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { useAssetPricesQuery } from '@perawallet/wallet-core-assets'
import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { useHomeChainScope } from '@hooks/useHomeChainScope'

type UsePreferredAmountResult = {
    displayCurrency: string
    convertedValue: Nullable<Decimal>
    isPending: boolean
}

export const usePreferredAmount = (
    sourceAmount: Maybe<Decimal>,
    sourceAssetId: string,
    preFetchedUsdPrice?: Decimal,
    scope?: ChainScope,
): UsePreferredAmountResult => {
    const currencyScope = useHomeChainScope()
    const assetScope = scope ?? currencyScope
    const { preferredCurrency, usdToPreferred } = useCurrency(currencyScope)

    // Skip per-item price fetch when a pre-fetched price is provided (bulk query optimization)
    const hasPreFetchedUsdPrice = preFetchedUsdPrice !== undefined
    const priceIDs = useMemo(
        () => (hasPreFetchedUsdPrice ? [] : [sourceAssetId]),
        [hasPreFetchedUsdPrice, sourceAssetId],
    )
    const { data: usdPrices, isPending: usdPricesPending } =
        useAssetPricesQuery(assetScope, priceIDs, !hasPreFetchedUsdPrice)

    const isPending = !hasPreFetchedUsdPrice && usdPricesPending

    const convertedValue = useMemo(() => {
        if (!sourceAmount) return null
        if (isPending) return null

        // No price row means the price is unknown, not zero: a priced asset
        // whose fetch failed must not read as worthless.
        const resolvedUsdPrice =
            preFetchedUsdPrice ?? usdPrices?.get(sourceAssetId)?.usdPrice
        if (resolvedUsdPrice == null) {
            // Holding none is worth nothing, whether or not the asset is priced.
            return sourceAmount.isZero() ? usdToPreferred(sourceAmount) : null
        }
        return usdToPreferred(sourceAmount.mul(resolvedUsdPrice))
    }, [
        sourceAmount,
        isPending,
        preFetchedUsdPrice,
        usdPrices,
        sourceAssetId,
        usdToPreferred,
    ])

    return {
        displayCurrency: preferredCurrency,
        convertedValue,
        isPending,
    }
}
