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

import type { ScopedAssetSearchResult } from '@perawallet/wallet-core-assets'
import {
    recentSearchKey,
    type RecentSearch,
} from '../../store/useDiscoverRecentSearchesStore'
import type { DiscoverDapp } from '../../types'
import type { UseDiscoverSearchScreenResult } from './useDiscoverSearchScreen'

export type SearchRow =
    | { key: string; kind: 'recentHeader' }
    | { key: string; kind: 'noRecent' }
    | { key: string; kind: 'recent'; recent: RecentSearch; recentKey: string }
    | { key: string; kind: 'typedUrl'; url: string }
    | { key: string; kind: 'webSearch' }
    | { key: string; kind: 'dapp'; dapp: DiscoverDapp }
    | { key: string; kind: 'asset'; result: ScopedAssetSearchResult }
    | { key: string; kind: 'showUnvetted'; preview: string }
    | { key: string; kind: 'incomplete' }
    | { key: string; kind: 'unavailable' }
    | { key: string; kind: 'dappsUnavailable' }
    | { key: string; kind: 'noResults' }
    | { key: string; kind: 'loading' }

type RowsInput = Pick<
    UseDiscoverSearchScreenResult,
    | 'filter'
    | 'isTyping'
    | 'isDebouncing'
    | 'typedUrl'
    | 'isWebSearchRowVisible'
    | 'dappResults'
    | 'assetResults'
    | 'hiddenUnvettedResults'
    | 'isLoadingDapps'
    | 'isDappSearchUnavailable'
    | 'isLoadingAssets'
    | 'isLoadingMoreAssets'
    | 'isAssetSearchIncomplete'
    | 'isAssetSearchUnavailable'
    | 'recents'
>

const recentRows = (recents: RecentSearch[]): SearchRow[] => {
    if (recents.length === 0) return [{ key: 'no-recent', kind: 'noRecent' }]
    return [
        { key: 'recent-header', kind: 'recentHeader' },
        ...recents.map((recent): SearchRow => {
            const recentKey = recentSearchKey(recent)
            return {
                key: `recent:${recentKey}`,
                kind: 'recent',
                recent,
                recentKey,
            }
        }),
    ]
}

const isLoadingTab = (input: RowsInput): boolean => {
    if (input.isDebouncing) return true
    if (input.filter === 'dapps') return input.isLoadingDapps
    if (input.filter === 'markets') return input.isLoadingAssets
    return input.isLoadingDapps || input.isLoadingAssets
}

const PREVIEWED_UNVETTED_COUNT = 3

/** The first few held-back names, so the row says what it would bring in. */
const unvettedPreview = (results: ScopedAssetSearchResult[]): string =>
    results
        .slice(0, PREVIEWED_UNVETTED_COUNT)
        // Nameless assets come back with an empty name, not a missing one.
        .map(({ asset }) => asset.name || asset.unitName || asset.assetId)
        .join(', ')

/** The flat list the search screen renders: recents when empty, results when typing. */
export const toSearchRows = (input: RowsInput): SearchRow[] => {
    if (!input.isTyping) return recentRows(input.recents)

    const rows: SearchRow[] = []
    // A typed URL is itself the result: its row opens the page in the browser.
    const hasTypedUrlRow =
        input.isWebSearchRowVisible && input.typedUrl !== null
    if (hasTypedUrlRow && input.typedUrl !== null) {
        rows.push({ key: 'typed-url', kind: 'typedUrl', url: input.typedUrl })
    }
    // dApps are not searched under Markets.
    const isDappsUnavailable =
        input.filter !== 'markets' && input.isDappSearchUnavailable
    if (isDappsUnavailable) {
        rows.push({ key: 'dapps-unavailable', kind: 'dappsUnavailable' })
    }
    for (const dapp of input.dappResults) {
        rows.push({ key: `dapp:${dapp.url}`, kind: 'dapp', dapp })
    }

    // The asset notices never show under dApps, where assets are not searched.
    const showsAssets = input.filter !== 'dapps'
    const isUnavailable = showsAssets && input.isAssetSearchUnavailable
    if (isUnavailable) {
        rows.push({ key: 'unavailable', kind: 'unavailable' })
    } else if (showsAssets && input.isAssetSearchIncomplete) {
        rows.push({ key: 'incomplete', kind: 'incomplete' })
    }
    for (const result of input.assetResults) {
        rows.push({
            key: `asset:${result.scope.chainId}:${result.asset.assetId}`,
            kind: 'asset',
            result,
        })
    }

    if (input.hiddenUnvettedResults.length > 0) {
        rows.push({
            key: 'show-unvetted',
            kind: 'showUnvetted',
            preview: unvettedPreview(input.hiddenUnvettedResults),
        })
    }

    if (isLoadingTab(input) || input.isLoadingMoreAssets) {
        rows.push({ key: 'loading', kind: 'loading' })
    } else if (
        !hasTypedUrlRow &&
        !isUnavailable &&
        !isDappsUnavailable &&
        input.dappResults.length === 0 &&
        input.assetResults.length === 0 &&
        input.hiddenUnvettedResults.length === 0
    ) {
        rows.push({ key: 'no-results', kind: 'noResults' })
    }
    // The web search is the way out when nothing in the app fits, so it comes after what does.
    if (input.isWebSearchRowVisible && !hasTypedUrlRow) {
        rows.push({ key: 'web-search', kind: 'webSearch' })
    }
    return rows
}
