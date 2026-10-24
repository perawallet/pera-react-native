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
import { getAccountCollectiblesLite } from '@perawallet/wallet-core-accounts'
import { getAssetsByIds } from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    MAX_WIDGET_NFTS,
    selectWidgetNftImages,
    toWidgetNftCandidate,
    type WidgetNftCandidate,
} from '@modules/widgets'

export type UseWatchNftsQueryResult = {
    /** `undefined` while loading or disabled. */
    nfts: WidgetNftCandidate[] | undefined
}

// Bounds each `IN (…)` list on a wallet holding thousands of collectibles.
const LOOKUP_CHUNK_SIZE = 200

// Stable, so an effect keyed on the list doesn't re-fire on every render.
const NO_NFTS: WidgetNftCandidate[] = []

const loadNfts = async (
    addresses: string[],
    scope: ChainScope,
): Promise<WidgetNftCandidate[]> => {
    const rows = await Promise.all(
        addresses.map(address =>
            getAccountCollectiblesLite({
                sources: [{ address, scope }],
                includeZeroBalance: false,
            }),
        ),
    )
    // The state builder filters by asset id, so a repeat would take a second slot.
    const assetIds = [...new Set(rows.flat().map(row => row.assetId))]

    // Newest first, which is where spam collects, so a favorite can sit far
    // down the list: walk it all, but stop as soon as the watch has enough.
    const nfts: WidgetNftCandidate[] = []
    for (
        let start = 0;
        start < assetIds.length && nfts.length < MAX_WIDGET_NFTS;
        start += LOOKUP_CHUNK_SIZE
    ) {
        const chunk = assetIds.slice(start, start + LOOKUP_CHUNK_SIZE)
        // Sequential on purpose: each chunk may fill the cap and end the walk.
        const assets = await getAssetsByIds({ assetIds: chunk, scope })
        const assetsById = new Map(assets.map(asset => [asset.assetId, asset]))
        // Walks `chunk`, not `assets`: the lookup's order is the SQL join's,
        // and the list must not reshuffle between syncs.
        for (const assetId of chunk) {
            const asset = assetsById.get(assetId)
            if (asset?.peraMetadata?.isFavorited !== true) continue
            const candidate = toWidgetNftCandidate(asset)
            // An NFT whose image can't be sent would only take a slot.
            if (candidate && selectWidgetNftImages([candidate]).length > 0) {
                nfts.push(candidate)
            }
        }
    }
    return nfts.slice(0, MAX_WIDGET_NFTS)
}

export const useWatchNftsQuery = (
    addresses: string[],
    scope: ChainScope,
    isEnabled: boolean,
): UseWatchNftsQueryResult => {
    const sortedAddresses = [...addresses].sort()
    const hasAddresses = addresses.length > 0
    const { data, isError } = useQuery({
        queryKey: ['watch', 'nfts', scope, sortedAddresses],
        queryFn: () => loadNfts(sortedAddresses, scope),
        enabled: isEnabled && hasAddresses,
        // Local SQLite reads; must not pause offline.
        networkMode: 'always',
    })

    if (!isEnabled) return { nfts: undefined }
    // "Loading" holds back the whole watch state, so a failed first read must
    // resolve to no NFTs rather than leave the watch waiting. A failed refetch
    // keeps the data it already has.
    if (!hasAddresses || (isError && data === undefined)) {
        return { nfts: NO_NFTS }
    }
    return { nfts: data }
}
