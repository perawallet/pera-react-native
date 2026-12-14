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
import type { AssetPrices } from '../models'
import { getAssetPricesQueryKey } from './querykeys'
import { logger, useStableIdList } from '@perawallet/wallet-core-shared'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { getAssetPricesByIds } from '../db'
import { fetchAndPersistPrices } from '../sync/price-syncer'

type UseAssetPricesQueryResult = {
    data: AssetPrices
    isPending: boolean
    isFetched: boolean
    isRefetching: boolean
    isError: boolean
    isPaused: boolean
}

type UseAssetPricesQueryOptions = {
    /**
     * Fetch+persist the prices of the ids (those fresh enough are skipped)
     * before reading, for flows that value assets the user may not hold (a
     * signing review). Best effort: a failed fetch falls back to the stored
     * rows rather than failing.
     */
    fetchMissing?: boolean
}

export const useAssetPricesQuery = (
    scope: ChainScope,
    ids: string[],
    enabled?: boolean,
    { fetchMissing = false }: UseAssetPricesQueryOptions = {},
): UseAssetPricesQueryResult => {
    // Keep a stable reference to ids — only update when the actual content
    // changes. This prevents query recomputation when callers pass a new array
    // with the same values.
    const stableIds = useStableIdList(ids)

    const isEnabled = enabled ?? true

    const query = useQuery({
        queryKey: getAssetPricesQueryKey(stableIds, scope, { fetchMissing }),
        enabled: isEnabled,
        staleTime: Infinity,
        queryFn: async () => {
            if (fetchMissing) {
                // Every requested id, not only those with no row: a token the
                // user doesn't hold is never refreshed by the background sync,
                // and the fetch skips any price fresher than its own TTL.
                try {
                    await fetchAndPersistPrices(stableIds, scope)
                } catch (error) {
                    logger.warn('Could not fetch prices for requested assets', {
                        error,
                    })
                }
            }
            return getAssetPricesByIds({ assetIds: stableIds, scope })
        },
        // SQLite is the source of truth; run the queryFn even while offline instead
        // of pausing it (TanStack's default networkMode: 'online'), which would strand
        // consumers in `pending`.
        networkMode: 'always',
    })

    return useMemo(() => {
        const assetPrices: AssetPrices = new Map()
        query.data?.forEach(row => {
            assetPrices.set(row.assetId, {
                assetId: row.assetId,
                usdPrice: row.usdPrice,
                ...(row.usdChange24hPercent && {
                    usdChange24hPercent: row.usdChange24hPercent,
                }),
            })
        })
        return {
            data: assetPrices,
            isPending: isEnabled && query.isPending,
            isFetched: query.isFetched,
            isRefetching: query.isRefetching,
            isError: query.isError,
            isPaused: query.isPaused,
        }
    }, [
        query.data,
        isEnabled,
        query.isPending,
        query.isFetched,
        query.isRefetching,
        query.isError,
        query.isPaused,
    ])
}
