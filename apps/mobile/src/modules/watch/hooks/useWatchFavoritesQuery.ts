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
import { useFavoritedHoldingsQuery } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import type { Maybe } from '@perawallet/wallet-core-shared'
import type { WatchFavoriteInput } from '../state'

export type UseWatchFavoritesQueryResult = {
    /** `undefined` while loading or disabled; null when they could not be read. */
    favorites: Maybe<WatchFavoriteInput[]>
}

// A wrist list is read at a glance, and every row is a line in the state sent
// to the watch.
const MAX_FAVORITES = 20

// Stable, so an effect keyed on the list doesn't re-fire on every render.
const NO_FAVORITES: WatchFavoriteInput[] = []

export const useWatchFavoritesQuery = (
    addresses: string[],
    scope: ChainScope,
    isEnabled: boolean,
): UseWatchFavoritesQueryResult => {
    const canToggleAlert = useChainCapability(scope.chainId, 'priceAlerts')
    const { holdings, isError } = useFavoritedHoldingsQuery(addresses, scope, {
        limit: MAX_FAVORITES,
        enabled: isEnabled,
    })
    // The capability is applied here rather than in the query so a flip needs no re-read.
    const favorites = useMemo(
        () =>
            holdings?.map(({ asset, usdPrice }) => ({
                assetId: asset.assetId,
                name: asset.name ?? asset.assetId,
                unitName: asset.unitName ?? asset.assetId,
                usdPrice,
                isPriceAlertEnabled:
                    asset.peraMetadata?.isPriceAlertEnabled === true,
                canToggleAlert,
            })),
        [holdings, canToggleAlert],
    )

    if (!isEnabled) return { favorites: undefined }
    if (addresses.length === 0) return { favorites: NO_FAVORITES }
    // "Loading" holds back the whole watch state, so a failed first read must
    // resolve rather than leave the watch waiting. A failed refetch keeps the
    // data it already has.
    if (isError && holdings === undefined) return { favorites: null }
    return { favorites }
}
