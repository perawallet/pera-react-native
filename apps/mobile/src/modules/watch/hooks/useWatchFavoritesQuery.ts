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
import { useQuery } from '@tanstack/react-query'
import type { Decimal } from 'decimal.js'
import { getAccountHoldingsLite } from '@perawallet/wallet-core-accounts'
import { getAssetsByIds } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { WatchFavoriteInput } from '../state'

export type UseWatchFavoritesQueryResult = {
    /** `undefined` while loading or disabled. */
    favorites: WatchFavoriteInput[] | undefined
}

// A wrist list is read at a glance, and every row is a line in the state sent
// to the watch.
const MAX_FAVORITES = 20

// Stable, so an effect keyed on the list doesn't re-fire on every render.
const NO_FAVORITES: WatchFavoriteInput[] = []

type FavoriteRow = Omit<WatchFavoriteInput, 'canToggleAlert'>

const loadFavorites = async (
    addresses: string[],
    scope: ChainScope,
): Promise<FavoriteRow[]> => {
    const rows = await Promise.all(
        addresses.map(address =>
            getAccountHoldingsLite({
                sources: [{ address, scope }],
                hideZeroBalance: true,
                hideNfts: true,
            }),
        ),
    )
    // The price is the asset's, so whichever account lists it first will do.
    const prices = new Map<string, Nullable<Decimal>>()
    for (const row of rows.flat()) {
        if (row.isFavorited && !prices.has(row.assetId)) {
            prices.set(row.assetId, row.usdPrice)
        }
    }
    const favorited = [...prices].slice(0, MAX_FAVORITES)
    if (favorited.length === 0) return []

    const assets = await getAssetsByIds({
        assetIds: favorited.map(([assetId]) => assetId),
        scope,
    })
    const assetsById = new Map(assets.map(asset => [asset.assetId, asset]))
    // Walks `favorited`, not `assets`: the lookup's order is the SQL join's,
    // and the list must not reshuffle between syncs.
    return favorited.flatMap(([assetId, usdPrice]) => {
        const asset = assetsById.get(assetId)
        if (!asset) return []
        return [
            {
                assetId,
                name: asset.name ?? assetId,
                unitName: asset.unitName ?? assetId,
                usdPrice,
                isPriceAlertEnabled:
                    asset.peraMetadata?.isPriceAlertEnabled === true,
            },
        ]
    })
}

export const useWatchFavoritesQuery = (
    addresses: string[],
    scope: ChainScope,
    isEnabled: boolean,
): UseWatchFavoritesQueryResult => {
    const sortedAddresses = [...addresses].sort()
    const hasAddresses = addresses.length > 0
    const canToggleAlert = useChainCapability(scope.chainId, 'priceAlerts')
    const { data, isError } = useQuery({
        queryKey: ['watch', 'favorites', scope, sortedAddresses],
        queryFn: () => loadFavorites(sortedAddresses, scope),
        enabled: isEnabled && hasAddresses,
        // Local SQLite reads; must not pause offline.
        networkMode: 'always',
    })
    // Applied here rather than in the query so a capability flip needs no re-read.
    const favorites = useMemo(
        () => data?.map(row => ({ ...row, canToggleAlert })),
        [data, canToggleAlert],
    )

    if (!isEnabled) return { favorites: undefined }
    // "Loading" holds back the whole watch state, so a failed first read must
    // resolve to no favorites rather than leave the watch waiting. A failed
    // refetch keeps the data it already has.
    if (!hasAddresses || (isError && data === undefined)) {
        return { favorites: NO_FAVORITES }
    }
    return { favorites }
}
