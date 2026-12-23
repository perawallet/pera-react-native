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

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type RefObject,
} from 'react'
import {
    PeraAssetVerificationTier,
    useAssetSearchAcrossScopesQuery,
    type ScopedAssetSearchResult,
} from '@perawallet/wallet-core-assets'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { useSelectedScopes } from '@perawallet/wallet-core-chain-shared'
import {
    logger,
    useDebouncedValue,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    AnalyticsMetadataKey as Key,
    DiscoverEvent,
    trackEvent,
} from '@analytics'
import { toValidatedBrowserUrl } from '@modules/webview'
import type { PWFlatListRef } from '@components/core'
import type { FilterOption } from '@components/FilterSelection'
import { useAppNavigation } from '@hooks/useAppNavigation'
import { useCapableChainIds } from '@hooks/useCapableChainIds'
import { useLanguage } from '@hooks/useLanguage'
import { SEARCH_DEBOUNCE_TIME } from '@constants/ui'
import { useDiscoverChainIds } from '../../hooks/useDiscoverChainIds'
import { useDiscoverDirectory } from '../../hooks/useDiscoverDirectory'
import { useOpenDapp } from '../../hooks/useOpenDapp'
import { useToggleDiscoverFavorite } from '../../hooks/useToggleDiscoverFavorite'
import { useDiscoverFavoritesStore } from '../../store/useDiscoverFavoritesStore'
import {
    useDiscoverRecentSearchesStore,
    type RecentSearch,
} from '../../store/useDiscoverRecentSearchesStore'
import type { DiscoverDapp } from '../../types'
import {
    dappEventPayload,
    stripUrlQueryAndHash,
} from '../../utils/discoverAnalytics'
import { filterDappsByQuery } from '../../utils/filterDappsByQuery'
import { looksLikeUrl } from '../../utils/looksLikeUrl'
import { normalizeDappUrl } from '../../utils/normalizeDappUrl'
import {
    isCollectibleResult,
    isRelevantSearchResult,
    rankSearchAssets,
} from '../../utils/rankSearchAssets'
import { dappFromUrl } from '../../utils/toDiscoverDapp'

const WEB_SEARCH_URL_PREFIX = 'https://duckduckgo.com/?q='
// Analytics never receives the searched text, only that the web search ran.
const WEB_SEARCH_EVENT_PAYLOAD = { [Key.DappUrl]: 'https://duckduckgo.com/' }

// Pages asked for in a row without the list gaining a row. A request can fail,
// or bring only rows this screen drops, and either leaves the list as short as
// it was: its end, or the read-ahead, would then ask again without limit.
const MAX_PAGES_WITHOUT_A_NEW_ROW = 3

const isVerifiedAsset = ({ asset }: ScopedAssetSearchResult): boolean =>
    asset.peraMetadata?.verificationTier === PeraAssetVerificationTier.verified

export type DiscoverSearchFilter = 'all' | 'markets' | 'dapps'

export type UseDiscoverSearchScreenResult = {
    query: string
    setQuery: (q: string) => void
    filter: DiscoverSearchFilter
    setFilter: (f: DiscoverSearchFilter) => void
    filterOptions: FilterOption<DiscoverSearchFilter>[]
    isTyping: boolean
    /** True while the typed text has not yet reached the searches. */
    isDebouncing: boolean
    typedUrl: Nullable<string>
    isWebSearchRowVisible: boolean
    dappResults: DiscoverDapp[]
    assetResults: ScopedAssetSearchResult[]
    /**
     * Unvetted assets (unverified or suspicious) held back while a vetted
     * result answers the query: they often carry that result's name, and would
     * crowd it off the screen.
     */
    hiddenUnvettedResults: ScopedAssetSearchResult[]
    showUnvetted: () => void
    showChains: boolean
    isLoadingDapps: boolean
    isDappSearchUnavailable: boolean
    isLoadingAssets: boolean
    /** More asset results are loading below the ones already listed. */
    isLoadingMoreAssets: boolean
    isAssetSearchIncomplete: boolean
    isAssetSearchUnavailable: boolean
    recents: RecentSearch[]
    isFavorite: (url: string) => boolean
    isVerified: (url: string) => boolean
    submit: () => void
    openTypedUrl: () => void
    openWebSearch: () => void
    openDapp: (d: DiscoverDapp) => void
    openAsset: (r: ScopedAssetSearchResult) => void
    openRecent: (r: RecentSearch) => void
    toggleFavorite: (d: DiscoverDapp) => void
    toggleTypedUrlFavorite: () => void
    removeRecent: (key: string) => void
    clearRecents: () => void
    loadMoreAssets: () => void
    cancel: () => void
    listRef: RefObject<Nullable<PWFlatListRef>>
}

export const useDiscoverSearchScreen = (): UseDiscoverSearchScreenResult => {
    const { t } = useLanguage()
    const navigation = useAppNavigation()
    const { openDapp: openDappPage, openWebPage } = useOpenDapp()
    const toggle = useToggleDiscoverFavorite()
    const directory = useDiscoverDirectory()
    const discoverChainIds = useDiscoverChainIds()
    const scopes = useSelectedScopes(useCapableChainIds('assetSearch'))
    const favorites = useDiscoverFavoritesStore(s => s.favorites)
    const storedRecents = useDiscoverRecentSearchesStore(s => s.items)
    const pushRecent = useDiscoverRecentSearchesStore(s => s.push)
    const removeRecent = useDiscoverRecentSearchesStore(s => s.remove)
    const clearRecents = useDiscoverRecentSearchesStore(s => s.clear)

    // An asset recent is only valid on the network it was found on, and only
    // while its chain still supports asset search.
    const recents = useMemo(() => {
        const searchableScopes = new Set(scopes.map(toScopeKey))
        return storedRecents.filter(
            recent =>
                recent.kind !== 'asset' ||
                searchableScopes.has(
                    toScopeKey({
                        chainId: recent.ref.chainId,
                        networkId: recent.networkId,
                    }),
                ),
        )
    }, [storedRecents, scopes])

    const [query, setQuery] = useState('')
    const [filter, setFilter] = useState<DiscoverSearchFilter>('all')
    const listRef = useRef<PWFlatListRef>(null)

    // The list keeps its offset when its rows change, so a short result set
    // would sit above the viewport and read as empty.
    useEffect(() => {
        listRef.current?.scrollToOffset({ offset: 0, animated: false })
    }, [query, filter])
    const debounced = useDebouncedValue(query, SEARCH_DEBOUNCE_TIME)
    const isTyping = query.trim() !== ''

    const filterOptions = useMemo<FilterOption<DiscoverSearchFilter>[]>(
        () => [
            {
                value: 'all',
                label: t('discover.search.filter_all'),
                testID: 'discover_search_filter_all',
            },
            {
                value: 'markets',
                label: t('discover.search.filter_markets'),
                testID: 'discover_search_filter_markets',
            },
            {
                value: 'dapps',
                label: t('discover.search.filter_dapps'),
                testID: 'discover_search_filter_dapps',
            },
        ],
        [t],
    )

    const matchedDapps = useMemo(
        () => filterDappsByQuery(directory.projects, debounced),
        [directory.projects, debounced],
    )
    // Every chip shares one asset query, so a chip change never refetches.
    const assetSearch = useAssetSearchAcrossScopesQuery(debounced, scopes, {
        enabled: debounced.trim().length > 0,
    })
    // Ranked once for both chips; Markets then drops what is not a token.
    // Each page is ranked on its own, so a later page lands below the rows
    // already read instead of reordering them.
    const rankedAssets = useMemo(
        () =>
            assetSearch.resultPages.flatMap(page =>
                rankSearchAssets(
                    page.filter(result =>
                        isRelevantSearchResult(result, debounced),
                    ),
                    debounced,
                ),
            ),
        [assetSearch.resultPages, debounced],
    )
    const {
        hasNextPage: hasMoreAssets,
        isFetchingNextPage: isFetchingMoreAssets,
        fetchNextPage: fetchMoreAssets,
    } = assetSearch
    const chipAssets = useMemo(() => {
        if (filter === 'dapps') return []
        if (filter === 'markets') {
            return rankedAssets.filter(result => !isCollectibleResult(result))
        }
        return rankedAssets
    }, [filter, rankedAssets])

    const typedUrl = useMemo(
        () =>
            looksLikeUrl(query) ? toValidatedBrowserUrl(query.trim()) : null,
        [query],
    )

    // The typed-URL row already stands for a directory dApp at the same url.
    const dappResults = useMemo(() => {
        if (filter === 'markets') return []
        if (typedUrl === null || filter !== 'all') return matchedDapps
        const typedKey = normalizeDappUrl(typedUrl)
        return matchedDapps.filter(d => normalizeDappUrl(d.url) !== typedKey)
    }, [filter, matchedDapps, typedUrl])

    const verifiedUrls = directory.verifiedUrls
    const isVerified = useCallback(
        (url: string) => verifiedUrls.has(normalizeDappUrl(url) ?? ''),
        [verifiedUrls],
    )
    const isFavorite = useCallback(
        (url: string) => {
            const key = normalizeDappUrl(url)
            return key !== null && key in favorites
        },
        [favorites],
    )

    // Per query: a new search starts folded again.
    const [unvettedShownFor, setUnvettedShownFor] =
        useState<Nullable<string>>(null)
    const showUnvetted = useCallback(
        () => setUnvettedShownFor(debounced),
        [debounced],
    )
    const hasVerifiedMatch =
        chipAssets.some(isVerifiedAsset) ||
        dappResults.some(dapp => isVerified(dapp.url))
    // Decided once per query and chip, from the first asset page with the directory in:
    // deciding on every page would fold rows the user has already scrolled
    // past, and shrink the list under the paging budget.
    const isFoldSettled =
        assetSearch.resultPages.length > 0 && !directory.isLoading
    // Per chip too: what answers the query differs between chips.
    const pagingKey = `${filter}:${debounced}`
    const [foldDecision, setFoldDecision] =
        useState<Nullable<{ key: string; fold: boolean }>>(null)
    if (isFoldSettled && foldDecision?.key !== pagingKey) {
        setFoldDecision({ key: pagingKey, fold: hasVerifiedMatch })
    }
    const shouldFold =
        foldDecision?.key === pagingKey ? foldDecision.fold : hasVerifiedMatch
    const isFoldingUnvetted = shouldFold && unvettedShownFor !== debounced
    const assetResults = useMemo(
        () =>
            isFoldingUnvetted ? chipAssets.filter(isVerifiedAsset) : chipAssets,
        [isFoldingUnvetted, chipAssets],
    )
    const hiddenUnvettedResults = useMemo(
        () =>
            isFoldingUnvetted
                ? chipAssets.filter(result => !isVerifiedAsset(result))
                : [],
        [isFoldingUnvetted, chipAssets],
    )

    const listedAssetCount = assetResults.length
    const pageTurns = useRef({ key: pagingKey, listed: 0, asked: 0 })
    const loadMoreAssets = useCallback(() => {
        if (filter === 'dapps' || !hasMoreAssets || isFetchingMoreAssets) return
        const turns = pageTurns.current
        if (turns.key !== pagingKey || listedAssetCount !== turns.listed) {
            pageTurns.current = {
                key: pagingKey,
                listed: listedAssetCount,
                asked: 0,
            }
        }
        if (pageTurns.current.asked >= MAX_PAGES_WITHOUT_A_NEW_ROW) return
        pageTurns.current.asked += 1
        fetchMoreAssets()
    }, [
        filter,
        hasMoreAssets,
        isFetchingMoreAssets,
        pagingKey,
        listedAssetCount,
        fetchMoreAssets,
    ])

    // A page can hold only rows this chip drops, with a match on the next
    // one; reading on keeps that from showing as "No results". A folded row
    // already stands for the held-back results, so it needs no rescue.
    const hasLoadedAssetPage = assetSearch.resultPages.length > 0
    const hasNoAssetToShow =
        listedAssetCount === 0 && hiddenUnvettedResults.length === 0
    useEffect(() => {
        if (hasNoAssetToShow && hasLoadedAssetPage) loadMoreAssets()
    }, [hasNoAssetToShow, hasLoadedAssetPage, loadMoreAssets])

    const openAssetDetails = useCallback(
        (
            assetId: string,
            chainId: ScopedAssetSearchResult['scope']['chainId'],
        ) => {
            navigation.navigate('TabBar', {
                screen: 'Home',
                params: {
                    screen: 'AssetDetails',
                    params: { assetId, chainId },
                },
            })
        },
        [navigation],
    )

    const openTypedUrl = useCallback(() => {
        if (typedUrl === null) return
        const dapp = dappFromUrl(typedUrl)
        if (dapp === null) {
            logger.warn('Discover search refused an invalid typed URL', {
                url: typedUrl,
            })
            return
        }
        pushRecent({ kind: 'url', url: typedUrl })
        trackEvent(DiscoverEvent.SearchResultTap, dappEventPayload(dapp, null))
        // The in-app browser star toggles the typed-URL favorite.
        openDappPage(dapp, null, 'typed')
    }, [typedUrl, pushRecent, openDappPage])

    const openWebSearch = useCallback(() => {
        const url = `${WEB_SEARCH_URL_PREFIX}${encodeURIComponent(query.trim())}`
        pushRecent({ kind: 'url', url })
        trackEvent(DiscoverEvent.SearchResultTap, WEB_SEARCH_EVENT_PAYLOAD)
        openWebPage(url)
    }, [query, pushRecent, openWebPage])

    const openDapp = useCallback(
        (dapp: DiscoverDapp) => {
            pushRecent({ kind: 'dapp', dapp })
            trackEvent(
                DiscoverEvent.SearchResultTap,
                dappEventPayload(dapp, null),
            )
            openDappPage(dapp, null, 'search')
        },
        [pushRecent, openDappPage],
    )

    const openAsset = useCallback(
        ({ scope, asset }: ScopedAssetSearchResult) => {
            pushRecent({
                kind: 'asset',
                ref: { chainId: scope.chainId, assetId: asset.assetId },
                networkId: scope.networkId,
                name: asset.name ?? '',
                unitName: asset.unitName ?? '',
                logo: asset.peraMetadata?.logo ?? null,
            })
            trackEvent(DiscoverEvent.SearchResultTap, {
                [Key.AssetId]: asset.assetId,
                [Key.ChainId]: scope.chainId,
            })
            openAssetDetails(asset.assetId, scope.chainId)
        },
        [pushRecent, openAssetDetails],
    )

    const openRecent = useCallback(
        (recent: RecentSearch) => {
            pushRecent(recent)
            switch (recent.kind) {
                case 'url': {
                    // A searched domain reopens as the typed-URL row opens it, so
                    // the in-browser star survives; a DuckDuckGo search stays plain.
                    const isWebSearch = recent.url.startsWith(
                        WEB_SEARCH_URL_PREFIX,
                    )
                    const dapp = isWebSearch ? null : dappFromUrl(recent.url)
                    if (isWebSearch) {
                        trackEvent(
                            DiscoverEvent.SearchResultTap,
                            WEB_SEARCH_EVENT_PAYLOAD,
                        )
                    } else {
                        trackEvent(
                            DiscoverEvent.SearchResultTap,
                            dapp === null
                                ? {
                                      [Key.DappUrl]: stripUrlQueryAndHash(
                                          recent.url,
                                      ),
                                  }
                                : dappEventPayload(dapp, null),
                        )
                    }
                    if (dapp === null) openWebPage(recent.url)
                    else openDappPage(dapp, null, 'typed')
                    return
                }
                case 'dapp': {
                    trackEvent(
                        DiscoverEvent.SearchResultTap,
                        dappEventPayload(recent.dapp, null),
                    )
                    openDappPage(recent.dapp, null, 'search')
                    return
                }
                case 'asset': {
                    trackEvent(DiscoverEvent.SearchResultTap, {
                        [Key.AssetId]: recent.ref.assetId,
                        [Key.ChainId]: recent.ref.chainId,
                    })
                    openAssetDetails(recent.ref.assetId, recent.ref.chainId)
                    return
                }
            }
        },
        [pushRecent, openWebPage, openDappPage, openAssetDetails],
    )

    const submit = useCallback(() => {
        if (typedUrl !== null) {
            openTypedUrl()
        } else if (isTyping) {
            openWebSearch()
        }
    }, [typedUrl, isTyping, openTypedUrl, openWebSearch])

    const toggleFavorite = useCallback(
        (dapp: DiscoverDapp) => {
            toggle(dapp, null)
        },
        [toggle],
    )

    const toggleTypedUrlFavorite = useCallback(() => {
        if (typedUrl === null) return
        const dapp = dappFromUrl(typedUrl)
        if (dapp !== null) toggle(dapp, null)
    }, [typedUrl, toggle])

    const cancel = useCallback(() => {
        navigation.goBack()
    }, [navigation])

    return {
        query,
        setQuery,
        filter,
        setFilter,
        filterOptions,
        isTyping,
        isDebouncing: query.trim() !== debounced.trim(),
        typedUrl,
        isWebSearchRowVisible: filter === 'all' && isTyping,
        dappResults,
        assetResults,
        hiddenUnvettedResults,
        showUnvetted,
        showChains: discoverChainIds.length > 1,
        isLoadingDapps: directory.isLoading,
        // An errored query with a cached list still searches that list.
        isDappSearchUnavailable:
            directory.isError && directory.projects.length === 0,
        isLoadingAssets:
            assetSearch.isLoading || (isFetchingMoreAssets && hasNoAssetToShow),
        isLoadingMoreAssets: isFetchingMoreAssets && !hasNoAssetToShow,
        // A later page that fails outright leaves the rows of the earlier ones.
        isAssetSearchIncomplete:
            assetSearch.isIncomplete ||
            (assetSearch.isError && hasLoadedAssetPage),
        isAssetSearchUnavailable: assetSearch.isUnavailable,
        recents,
        isFavorite,
        isVerified,
        submit,
        openTypedUrl,
        openWebSearch,
        openDapp,
        openAsset,
        openRecent,
        toggleFavorite,
        toggleTypedUrlFavorite,
        removeRecent,
        clearRecents,
        loadMoreAssets,
        cancel,
        listRef,
    }
}
