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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'
import { assetsChainAdapters } from '../chain-adapter'
import { useAssetMarketDataQuery } from './useAssetMarketDataQuery'
import { useAssetPricesQuery } from './useAssetPricesQuery'
import { useSingleAssetDetailsQuery } from './useSingleAssetDetailsQuery'

/**
 * Whether Pera's backend keeps a favorite or a price alert for the asset, by
 * the chain adapter's `isAssetTrackable`. Undefined while the asset or its
 * price is loading; true on a chain that sets no rule.
 */
export const useIsAssetTrackable = (
    scope: ChainScope,
    assetId: string,
): Optional<boolean> => {
    const adapter = assetsChainAdapters.has(scope.chainId)
        ? assetsChainAdapters.get(scope.chainId)
        : undefined
    const hasRule = adapter?.isAssetTrackable !== undefined

    const { data: asset, isPending: isAssetPending } =
        useSingleAssetDetailsQuery(assetId, scope)
    // Asks the price source first. A recorded miss is its latest answer even
    // while an older price row is still stored.
    const { hasNoMarketData, isPending: isMarketDataPending } =
        useAssetMarketDataQuery(scope, assetId)
    // Read after that fetch, under a key no pre-fetch read can have filled.
    const { data: prices, isPending: isPricePending } = useAssetPricesQuery(
        scope,
        [assetId],
        hasRule && !isMarketDataPending,
        { fetchMissing: true },
    )

    if (!adapter?.isAssetTrackable) return true
    if (isAssetPending || isMarketDataPending || isPricePending) {
        return undefined
    }
    if (!asset) return false
    const usdPrice = hasNoMarketData
        ? null
        : (prices.get(assetId)?.usdPrice ?? null)
    return adapter.isAssetTrackable(asset, usdPrice)
}
