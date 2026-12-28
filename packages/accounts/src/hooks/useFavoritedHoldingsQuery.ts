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

import { useQuery } from '@tanstack/react-query'
import type { Decimal } from 'decimal.js'
import { getAssetsByIds, type PeraAsset } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { getAccountHoldingsLite } from '../db'
import { getFavoritedHoldingsQueryKey } from './querykeys'

export type FavoritedHolding = {
    asset: PeraAsset
    /** The asset's USD price per display unit; null when unpriced. */
    usdPrice: Nullable<Decimal>
}

type UseFavoritedHoldingsQueryOptions = {
    limit: number
    enabled?: boolean
}

export type UseFavoritedHoldingsQueryResult = {
    /** In holdings order; `undefined` while loading or disabled. */
    holdings: Optional<FavoritedHolding[]>
    isError: boolean
}

const loadFavoritedHoldings = async (
    addresses: readonly string[],
    scope: ChainScope,
    limit: number,
): Promise<FavoritedHolding[]> => {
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
    const favorited = [...prices].slice(0, limit)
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
        return asset ? [{ asset, usdPrice }] : []
    })
}

/** Favorited assets `addresses` hold with a balance on `scope`, deduped across accounts. */
export const useFavoritedHoldingsQuery = (
    addresses: readonly string[],
    scope: ChainScope,
    { limit, enabled = true }: UseFavoritedHoldingsQueryOptions,
): UseFavoritedHoldingsQueryResult => {
    const sortedAddresses = [...addresses].sort()
    const { data, isError } = useQuery({
        queryKey: getFavoritedHoldingsQueryKey(sortedAddresses, scope, limit),
        queryFn: () => loadFavoritedHoldings(sortedAddresses, scope, limit),
        enabled: enabled && sortedAddresses.length > 0,
        // Local SQLite reads; must not pause offline.
        networkMode: 'always',
    })
    return { holdings: data, isError }
}
