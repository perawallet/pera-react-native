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
    createChainAdapterRegistry,
    type AssetPrice,
    type AssetRef,
    type ChainAssetData,
    type ChainId,
    type ChainScope,
    toScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import {
    AppError,
    CHART_QUERY_TIMEOUT_MS,
    ErrorCategory,
    isAlgoAssetName,
    isChainRefusedError,
    isPeraServiceUnavailableError,
    timeoutErrorOf,
    withTimeout,
    type HistoryPeriod,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { Decimal } from 'decimal.js'
import type { DisplayableAsset, PeraAsset, PeraAssetMetadata } from './models'
import { useAssetSearchAvailabilityStore } from './store/search-availability-store'

export type AssetVerdict = Partial<
    Pick<PeraAssetMetadata, 'verificationTier' | 'type'>
>

export type AssetAuthorities = {
    hasFreeze: boolean
    hasClawback: boolean
    freezeAddress: Nullable<string>
    clawbackAddress: Nullable<string>
}

/** `usdPrice: null`: the source answered that it knows no price for the asset. */
export type AssetPriceAnswer =
    | AssetPrice
    | { assetRef: AssetRef; usdPrice: null; usdChange24hPercent?: undefined }

export type AssetSearchParams = {
    query: string
    cursor?: string
    hasCollectible?: boolean
}

export type AssetSearchPage = {
    results: DisplayableAsset[]
    nextCursor: Optional<string>
}

/** How a chain keeps its own asset data on the cached asset row. */
export interface AssetChainDataCodec {
    /** Null when the asset carries nothing the chain keeps. */
    encode(asset: PeraAsset): Nullable<ChainAssetData>
    decode(data: ChainAssetData): Pick<PeraAsset, 'creator'>
}

/** One point of an asset's price over time. */
export type PriceHistoryPoint = {
    /** Unix ms. */
    timestamp: number
    /** USD per whole unit. */
    usdPrice: Decimal
}

/**
 * Where a chain's prices come from. A chain adds its member in the change that
 * adds the provider, like `ChainId`.
 */
export type PriceProvider = 'pera'

export type SyncAssetsOptions = {
    /**
     * The assets are on screen now, so a token stored without the backend's
     * metadata (no logo, no tier) is asked about again, at most once a day.
     */
    isOnDemand?: boolean
}

/** The chain-specific asset and price sources; registered by the chain package. */
export interface AssetsChainAdapter {
    chainId: ChainId
    /** The source `getPrices` reads. */
    priceProvider: PriceProvider
    /** Most refs one `getPrices` call may carry. */
    maxPriceIdsPerRequest: number
    /**
     * The chain's native asset. Must be the same instance on every call:
     * memoised consumers compare it by identity. Seeded, never fetched.
     */
    getNativeAsset(): PeraAsset
    /**
     * Fetches whatever is stale or missing for `refs` and persists it. Accepts
     * the native ref and skips it. Rejects a ref or a scope on another chain.
     */
    syncAssets(
        refs: AssetRef[],
        scope: ChainScope,
        options?: SyncAssetsOptions,
    ): Promise<void>
    /**
     * What Pera says of each ref the backend describes, by asset id; a ref it
     * doesn't describe is absent, and null means the scope can't be asked. A
     * collectible is marked by type alone. Asks only the backend and stores
     * nothing, since a stored row needs the chain's half too. Absent on a chain
     * whose assets never need judging before they're stored.
     */
    fetchAssetVerdicts?(
        refs: AssetRef[],
        scope: ChainScope,
    ): Promise<Nullable<ReadonlyMap<string, AssetVerdict>>>
    /**
     * The asset as the chain's sources for `scope` describe it, with any
     * third-party opinion (verification tier, logo) merged in. Persists the
     * chain-intrinsic half. The native ref resolves to `getNativeAsset()`
     * without a request. Rejects a ref or a scope on another chain.
     */
    getAssetMetadata(ref: AssetRef, scope: ChainScope): Promise<PeraAsset>
    /**
     * A collectible's metadata as `getAssetMetadata` reads it, or null for an
     * expected miss: a ref that isn't a collectible, a scope whose sources
     * don't serve collectibles, or one they don't know. Absent on a chain
     * whose collectibles are only ever read from the store.
     */
    findCollectibleMetadata?(
        ref: AssetRef,
        scope: ChainScope,
    ): Promise<Nullable<PeraAsset>>
    /**
     * The chain's own record of the asset, with no third-party opinion merged
     * in. Rejects a ref or a scope on another chain.
     */
    fetchOnChainAsset(ref: AssetRef, scope: ChainScope): Promise<PeraAsset>
    /**
     * Base units. Absent on a chain whose full on-chain read is as cheap as
     * this one; callers then take `fetchOnChainAsset`'s supply. Rejects a ref
     * or a scope on another chain.
     */
    fetchOnChainTotalSupply?(ref: AssetRef, scope: ChainScope): Promise<Decimal>
    /**
     * Absent on a chain whose tokens carry no freeze or clawback authority.
     * Rejects a ref or a scope on another chain.
     */
    fetchAssetAuthorities?(
        ref: AssetRef,
        scope: ChainScope,
    ): Promise<AssetAuthorities>
    /**
     * One page of assets matching `params.query`. Absent on a chain with no
     * asset search, whose `assetSearch` capability stays off. Rejects a scope
     * on another chain.
     */
    search?(
        params: AssetSearchParams,
        scope: ChainScope,
    ): Promise<AssetSearchPage>
    /**
     * USD per whole unit for each ref, keyed by the requested ref. A ref the
     * source says it has no price for answers `null`, never 0; one it was not
     * asked about or did not answer is left out, so that a gap can't pass for
     * a lost price. Resolves `[]` for no refs; rejects a ref or a scope on
     * another chain.
     */
    getPrices(refs: AssetRef[], scope: ChainScope): Promise<AssetPriceAnswer[]>
    /**
     * USD per whole unit over `period`, oldest first; `[]` when the source has
     * no chart for the asset. Absent on a chain with no price history, whose
     * `priceHistory` capability stays off. Rejects a ref or a scope on another
     * chain.
     */
    getPriceHistory?(
        ref: AssetRef,
        period: HistoryPeriod,
        scope: ChainScope,
    ): Promise<PriceHistoryPoint[]>
    /** Absent on a chain that keeps no asset data of its own. */
    chainData?: AssetChainDataCodec
    /**
     * Whether Pera's backend keeps a favorite or a price alert for the asset,
     * judged from its Pera metadata and its USD price per whole unit (null
     * when it has none). Absent on a chain whose backend takes any asset.
     */
    isAssetTrackable?(
        asset: DisplayableAsset,
        usdPrice: Nullable<Decimal>,
    ): boolean
}

export const assetsChainAdapters =
    createChainAdapterRegistry<AssetsChainAdapter>('assets')

export const assetsAdapterFor = (scope: ChainScope): AssetsChainAdapter =>
    assetsChainAdapters.get(scope.chainId)

/** @throws ChainAdapterNotRegisteredError */
export const nativeAssetFor = (chainId: ChainId): PeraAsset =>
    assetsChainAdapters.get(chainId).getNativeAsset()

/** {@link nativeAssetFor}, or undefined when this build doesn't ship the chain's assets adapter. */
export const findNativeAsset = (chainId: ChainId): Optional<PeraAsset> =>
    assetsChainAdapters.has(chainId) ? nativeAssetFor(chainId) : undefined

/** @throws ChainAdapterNotRegisteredError */
export const isNativeAssetId = (chainId: ChainId, assetId: string): boolean =>
    nativeAssetFor(chainId).assetId === assetId

/**
 * Asset id for a *trusted* display-currency code (a settings/backend value,
 * never an on-chain unit name): the native id when the code is the ALGO ticker,
 * else null (a fiat code). Bridges name-keyed trusted sources into the
 * id-keyed identity that amount renderers require.
 *
 * @throws ChainAdapterNotRegisteredError
 */
export const displayCurrencyToAssetId = (
    code: string,
    chainId: ChainId,
): Nullable<string> =>
    isAlgoAssetName(code) ? nativeAssetFor(chainId).assetId : null

const chainDataCodecFor = (chainId: ChainId): Optional<AssetChainDataCodec> =>
    assetsChainAdapters.has(chainId)
        ? assetsChainAdapters.get(chainId).chainData
        : undefined

/** Null when the chain's adapter isn't registered or declares no codec. */
export const encodeAssetChainData = (
    chainId: ChainId,
    asset: PeraAsset,
): Nullable<ChainAssetData> => chainDataCodecFor(chainId)?.encode(asset) ?? null

// Never throws: holdings reads run this for every rendered row.
export const decodeAssetChainData = (
    chainId: ChainId,
    data: Nullable<ChainAssetData>,
): Pick<PeraAsset, 'creator'> => {
    const codec = chainDataCodecFor(chainId)
    return data && codec ? codec.decode(data) : { creator: { address: '' } }
}

export class AssetSearchUnsupportedError extends AppError {
    readonly chainId: ChainId

    constructor(chainId: ChainId) {
        super(`Asset search is not supported on ${chainId}.`, {
            category: ErrorCategory.ASSETS,
            recoverable: false,
        })
        this.name = 'AssetSearchUnsupportedError'
        this.chainId = chainId
    }
}

/**
 * The scope can't be searched here, so the failure says nothing about what
 * exists: the chain has no search, its network has no Pera services, or the
 * backend hasn't switched the chain on. {@link searchAssetsAcrossScopes}
 * remembers it until relaunch, so the scope isn't asked again.
 */
export const isAssetSearchUnavailableError = (error: unknown): error is Error =>
    error instanceof AssetSearchUnsupportedError ||
    isPeraServiceUnavailableError(error) ||
    isChainRefusedError(error)

export class AssetPriceHistoryUnsupportedError extends AppError {
    readonly chainId: ChainId

    constructor(chainId: ChainId) {
        super(`Price history is not supported on ${chainId}.`, {
            category: ErrorCategory.ASSETS,
            recoverable: false,
        })
        this.name = 'AssetPriceHistoryUnsupportedError'
        this.chainId = chainId
    }
}

/**
 * The chain has no readable record of the asset: a wrong id, a deleted asset,
 * or one whose record doesn't parse. Screens show it as unavailable, so asking
 * is not a fault to report. A lookup that never got an answer keeps its own error.
 */
export class AssetUnavailableError extends AppError {
    constructor(assetId: string, originalError?: Error) {
        super(
            `Asset ${assetId} is unavailable.`,
            { category: ErrorCategory.ASSETS },
            originalError,
        )
        this.name = 'AssetUnavailableError'
    }
}

const NO_ASSET_AUTHORITIES: AssetAuthorities = {
    hasFreeze: false,
    hasClawback: false,
    freezeAddress: null,
    clawbackAddress: null,
}

const assetRefOn = (scope: ChainScope, assetId: string): AssetRef => ({
    chainId: scope.chainId,
    assetId,
})

// The wrappers below are async so a missing adapter rejects instead of
// throwing synchronously past a caller's `.catch`.
export const fetchAndPersistAssets = async (
    assetIds: string[],
    scope: ChainScope,
    options?: SyncAssetsOptions,
): Promise<void> => {
    await assetsAdapterFor(scope).syncAssets(
        assetIds.map(id => assetRefOn(scope, id)),
        scope,
        options,
    )
}

/** Null on a chain with no `fetchAssetVerdicts`. */
export const fetchAssetVerdicts = async (
    assetIds: string[],
    scope: ChainScope,
): Promise<Nullable<ReadonlyMap<string, AssetVerdict>>> => {
    const adapter = assetsAdapterFor(scope)
    return adapter.fetchAssetVerdicts
        ? adapter.fetchAssetVerdicts(
              assetIds.map(id => assetRefOn(scope, id)),
              scope,
          )
        : null
}

export const fetchAssetMetadata = async (
    assetId: string,
    scope: ChainScope,
): Promise<PeraAsset> =>
    assetsAdapterFor(scope).getAssetMetadata(assetRefOn(scope, assetId), scope)

/** Null for a miss, and on a chain with no `findCollectibleMetadata`. */
export const findCollectibleMetadata = async (
    assetId: string,
    scope: ChainScope,
): Promise<Nullable<PeraAsset>> => {
    const adapter = assetsAdapterFor(scope)
    return adapter.findCollectibleMetadata
        ? adapter.findCollectibleMetadata(assetRefOn(scope, assetId), scope)
        : null
}

export const fetchOnChainAsset = async (
    assetId: string,
    scope: ChainScope,
): Promise<PeraAsset> =>
    assetsAdapterFor(scope).fetchOnChainAsset(assetRefOn(scope, assetId), scope)

/** The chain's own total supply in base units, by the cheapest read the chain offers. */
export const fetchOnChainTotalSupply = async (
    assetId: string,
    scope: ChainScope,
): Promise<Decimal> => {
    const adapter = assetsAdapterFor(scope)
    const ref = assetRefOn(scope, assetId)
    return adapter.fetchOnChainTotalSupply
        ? adapter.fetchOnChainTotalSupply(ref, scope)
        : (await adapter.fetchOnChainAsset(ref, scope)).totalSupply
}

/** No authority, without a request, on a chain that declares no `fetchAssetAuthorities`. */
export const fetchAssetAuthorities = async (
    assetId: string,
    scope: ChainScope,
): Promise<AssetAuthorities> => {
    const adapter = assetsAdapterFor(scope)
    return adapter.fetchAssetAuthorities
        ? adapter.fetchAssetAuthorities(assetRefOn(scope, assetId), scope)
        : NO_ASSET_AUTHORITIES
}

/** Rejects with {@link AssetSearchUnsupportedError} on a chain that declares no `search`. */
export const searchAssets = async (
    params: AssetSearchParams,
    scope: ChainScope,
): Promise<AssetSearchPage> => {
    const adapter = assetsAdapterFor(scope)
    if (!adapter.search) throw new AssetSearchUnsupportedError(adapter.chainId)
    return adapter.search(params, scope)
}

export type ScopedAssetSearchResult = {
    scope: ChainScope
    asset: DisplayableAsset
}

/** One per searched scope, in its order: that scope's next cursor, or null once it has no more. */
export type ScopedAssetSearchCursors = readonly Nullable<string>[]

export type ScopedAssetSearchParams = Omit<AssetSearchParams, 'cursor'> & {
    /** Absent for the first page, which searches every scope from its start. */
    cursors?: ScopedAssetSearchCursors
}

export type ScopedAssetSearchPage = {
    results: ScopedAssetSearchResult[]
    /** Undefined once no scope has more. */
    nextCursors: Optional<ScopedAssetSearchCursors>
    /** Scopes whose search failed on this page, so their hits are missing. */
    failedScopes: ChainScope[]
}

/**
 * One page from each scope that still has more, concatenated in `scopes`
 * order. A scope whose search fails stops being searched while the others'
 * hits still show, and is named in `failedScopes`; a page with no hits
 * rejects with the first failure, so a failed search never reads as an empty
 * one. A scope that can't be searched here
 * ({@link isAssetSearchUnavailableError}) has nothing to find: it isn't named,
 * and decides only a page no scope answered.
 */
export const searchAssetsAcrossScopes = async (
    { cursors, ...params }: ScopedAssetSearchParams,
    scopes: readonly ChainScope[],
): Promise<ScopedAssetSearchPage> => {
    const { unavailableSearches, markSearchUnavailable } =
        useAssetSearchAvailabilityStore.getState()
    const searched = scopes.flatMap((scope, index) => {
        const cursor = cursors ? cursors[index] : undefined
        if (cursor === null) return []
        const remembered = unavailableSearches[toScopeKey(scope)]
        return [
            {
                index,
                scope,
                page:
                    remembered === undefined
                        ? searchAssets({ ...params, cursor }, scope)
                        : Promise.reject(remembered),
            },
        ]
    })
    const settled = await Promise.allSettled(searched.map(({ page }) => page))
    settled.forEach((outcome, position) => {
        if (
            outcome.status === 'rejected' &&
            isAssetSearchUnavailableError(outcome.reason)
        ) {
            markSearchUnavailable(searched[position]!.scope, outcome.reason)
        }
    })

    const nextCursors: Nullable<string>[] = scopes.map(() => null)
    const results = searched.flatMap(({ index, scope }, position) => {
        const outcome = settled[position]!
        if (outcome.status === 'rejected') return []
        nextCursors[index] = outcome.value.nextCursor ?? null
        return outcome.value.results.map(asset => ({ scope, asset }))
    })
    const rejections = settled.filter(
        (outcome): outcome is PromiseRejectedResult =>
            outcome.status === 'rejected',
    )
    const hasAnswer = rejections.length < settled.length
    const failure =
        rejections.find(
            ({ reason }) => !isAssetSearchUnavailableError(reason),
        ) ?? (hasAnswer ? undefined : rejections[0])
    if (results.length === 0 && failure) throw failure.reason
    return {
        results,
        nextCursors: nextCursors.some(cursor => cursor !== null)
            ? nextCursors
            : undefined,
        failedScopes: searched.flatMap(({ scope }, position) => {
            const outcome = settled[position]!
            return outcome.status === 'rejected' &&
                !isAssetSearchUnavailableError(outcome.reason)
                ? [scope]
                : []
        }),
    }
}

/** Rejects with {@link AssetPriceHistoryUnsupportedError} on a chain that declares no `getPriceHistory`. */
export const fetchAssetPriceHistory = async (
    assetId: string,
    period: HistoryPeriod,
    scope: ChainScope,
): Promise<PriceHistoryPoint[]> => {
    const adapter = assetsAdapterFor(scope)
    if (!adapter.getPriceHistory) {
        throw new AssetPriceHistoryUnsupportedError(adapter.chainId)
    }
    // One request, already bounded by its own timeout: unlike the account
    // histories, no fan-out is left running when this deadline fires.
    return withTimeout(
        adapter.getPriceHistory(assetRefOn(scope, assetId), period, scope),
        CHART_QUERY_TIMEOUT_MS,
        'asset price history',
        timeoutErrorOf,
    )
}
