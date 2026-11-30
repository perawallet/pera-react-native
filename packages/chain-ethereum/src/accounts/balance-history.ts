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

import { Decimal } from 'decimal.js'
import { z } from 'zod'
import {
    getAccountHoldings,
    hiddenAssetIdsOf,
    useHiddenTokensStore,
    type AccountsChainAdapter,
    type HoldingBalanceHistoryPoint,
    type PortfolioHistoryPoint,
} from '@perawallet/wallet-core-accounts'
import { buildIntegrityHeadersWhenReady } from '@perawallet/wallet-core-app-integrity'
import {
    getAssetPricesByIds,
    getAssetsByIds,
    type PriceHistoryPoint,
} from '@perawallet/wallet-core-assets'
import type {
    ChainContext,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    CHART_QUERY_TIMEOUT_MS,
    baseUnitsToDisplayUnits,
    createConcurrencyLimit,
    isNotFoundError,
    isPeraNetworkError,
    logger,
    partition,
    queryClient,
    type ConcurrencyLimit,
    type HistoryPeriod,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    eip155ChainIdOf,
    isEvmNftAssetId,
    toCaip19,
} from '../blockchain/utils/caip19'
import type { EvmChain } from '../chains/types'
import {
    ASSETS_MAX_IDS,
    ASSETS_SERVICE,
    fetchAssetItems,
    fetchPriceChartOrNotFound,
    PRICES_SERVICE,
} from '../assets/api/endpoints'
import {
    cachedWhitelist,
    type ListedTokens,
} from '../assets/api/whitelist-cache'

export const balanceHistoryPath = (eip155ChainId: number | string): string =>
    `/api/v3/evm/${eip155ChainId}/balance-history/`

// The backend's caps: per-field, and addresses × asset_ids × points per call.
const MAX_ADDRESSES = 10
const MAX_ASSETS = 200
const MAX_READS = 73_000

// The backend's grid for each period, and the chart interval on the same
// boundaries: a point is priced by the range-mode point at or before it.
const GRIDS: Record<
    HistoryPeriod,
    { points: number; interval: 'hourly' | 'daily' }
> = {
    'one-day': { points: 24, interval: 'hourly' },
    'one-week': { points: 168, interval: 'hourly' },
    'one-month': { points: 30, interval: 'daily' },
    'one-year': { points: 365, interval: 'daily' },
}

export const balanceHistorySchema = z.object({
    results: z.array(
        z.object({
            timestamp: z.string(),
            error: z.string().nullable(),
            // Base units by address, then lowercase CAIP-19 id. An id left out
            // held 0; null was unreadable.
            balances: z
                .record(z.string(), z.record(z.string(), z.string().nullable()))
                .nullable(),
        }),
    ),
})

export type BalanceHistoryResponse = z.infer<typeof balanceHistorySchema>

export type BalanceHistoryRequest = {
    addresses: string[]
    asset_ids: string[]
    period: HistoryPeriod
}

/** Base units by lowercase CAIP-19 id, summed over the requested addresses. */
type Balances = Map<string, Decimal>

export type GridPoint = {
    /** Unix ms. */
    timestamp: number
    balances: Balances
    /** Counted tokens (lowercase CAIP-19) whose balance the backend couldn't read at this point. */
    unreadable?: Set<string>
}

// One gate for every chart on every EVM chain: the account screens load
// several charts at once, each fanning out into one history call per 200
// tokens and one price chart per token ever held, and a burst that size meets
// the backend's rate limit and fails the chart.
const CHART_REQUESTS_IN_FLIGHT = 4
let chartRequestGate: Optional<ConcurrencyLimit>

// Most tokens the prices service has no chart for are spam, held by the
// hundred; asking again on every chart load costs a request each.
const UNCHARTED_RETRY_MS = 60 * 60_000

// Built on first use, so importing the adapter runs nothing.
const gatedChartRequest: ConcurrencyLimit = task => {
    chartRequestGate ??= createConcurrencyLimit(CHART_REQUESTS_IN_FLIGHT)
    return chartRequestGate(task)
}

// A token's own chart: a few requests, too few to meet the rate limit, that
// must not wait behind a portfolio's price charts.
const ungatedChartRequest: ConcurrencyLimit = task => task()

// Null when the chain has no balance history on the backend.
const requestBalanceHistory = async (
    scope: ChainScope,
    chain: EvmChain,
    addresses: string[],
    caip19Ids: string[],
    period: HistoryPeriod,
    signal?: AbortSignal,
) => {
    try {
        const { data } = await queryClient<unknown>({
            backend: 'pera',
            service: ASSETS_SERVICE,
            scope,
            method: 'POST',
            url: balanceHistoryPath(eip155ChainIdOf(scope, chain)),
            headers: await buildIntegrityHeadersWhenReady(),
            data: { addresses, asset_ids: caip19Ids, period },
            signal,
            timeout: CHART_QUERY_TIMEOUT_MS,
        })
        return balanceHistorySchema.parse(data).results
    } catch (error) {
        if (
            isPeraNetworkError(error) &&
            error.backendCode === 'balance_history_not_enabled'
        ) {
            return null
        }
        throw error
    }
}

/**
 * The period's past grid points, oldest first, split across as many calls as
 * the backend's caps need. A point any call failed to read is left out; one
 * before the chain's first block held nothing. Null when the chain has no
 * balance history.
 */
export const fetchGridBalances = async (
    scope: ChainScope,
    chain: EvmChain,
    addresses: string[],
    caip19Ids: string[],
    period: HistoryPeriod,
    signal?: AbortSignal,
    limit: ConcurrencyLimit = gatedChartRequest,
    /** Drops one address's balance of a token (lowercase address and CAIP-19 id) from the sums. */
    isExcluded?: (address: string, caip19: string) => boolean,
): Promise<Nullable<GridPoint[]>> => {
    const { points } = GRIDS[period]
    const calls = partition(
        addresses.map(address => address.toLowerCase()),
        MAX_ADDRESSES,
    ).flatMap(group =>
        partition(
            caip19Ids,
            Math.max(
                1,
                Math.min(
                    MAX_ASSETS,
                    Math.floor(MAX_READS / (group.length * points)),
                ),
            ),
        ).map(ids =>
            limit(() =>
                requestBalanceHistory(scope, chain, group, ids, period, signal),
            ),
        ),
    )
    const answers = await Promise.all(calls)
    if (answers.some(answer => answer === null)) return null

    const merged = new Map<
        string,
        Nullable<{ balances: Balances; unreadable: Set<string> }>
    >()
    for (const results of answers) {
        for (const { timestamp, error, balances } of results!) {
            if (!merged.has(timestamp)) {
                merged.set(timestamp, {
                    balances: new Map(),
                    unreadable: new Set(),
                })
            }
            const point = merged.get(timestamp)
            if (!point) continue
            if (error === 'before_chain_start') continue
            if (error !== null || !balances) {
                merged.set(timestamp, null)
                continue
            }
            const into = point.balances
            for (const [address, byAsset] of Object.entries(balances)) {
                for (const [id, amount] of Object.entries(byAsset)) {
                    const key = id.toLowerCase()
                    if (isExcluded?.(address.toLowerCase(), key)) continue
                    if (amount === null) {
                        point.unreadable.add(key)
                        continue
                    }
                    into.set(
                        key,
                        (into.get(key) ?? new Decimal(0)).plus(amount),
                    )
                }
            }
        }
    }
    return [...merged]
        .flatMap(([timestamp, point]) =>
            point ? [{ timestamp: Date.parse(timestamp), ...point }] : [],
        )
        .sort((a, b) => a.timestamp - b.timestamp)
}

export type PricedAsset = {
    decimals: number
    /** Oldest first. */
    prices: PriceHistoryPoint[]
}

/** USD per whole unit at the last chart point at or before `timestamp`. */
export const priceAt = (
    prices: PriceHistoryPoint[],
    timestamp: number,
): Nullable<Decimal> => {
    let price: Nullable<Decimal> = null
    for (const point of prices) {
        if (point.timestamp > timestamp) break
        price = point.usdPrice
    }
    return price
}

/**
 * An asset with no price yet at a point adds nothing to it, as on the account
 * screen. A point missing the balance of an asset priced there is left out
 * rather than valued as if it held none.
 */
export const valuePortfolio = (
    points: GridPoint[],
    assets: Map<string, PricedAsset>,
    nativeCaip19: string,
): PortfolioHistoryPoint[] =>
    points.flatMap(({ timestamp, balances, unreadable }) => {
        for (const id of unreadable ?? []) {
            const asset = assets.get(id)
            if (asset && priceAt(asset.prices, timestamp)) return []
        }
        let usdValue = new Decimal(0)
        for (const [id, baseUnits] of balances) {
            const asset = assets.get(id)
            const price = asset && priceAt(asset.prices, timestamp)
            if (!asset || !price) continue
            usdValue = usdValue.plus(
                baseUnitsToDisplayUnits(baseUnits, asset.decimals).times(price),
            )
        }
        const native = assets.get(nativeCaip19)
        const nativePrice = native && priceAt(native.prices, timestamp)
        return [
            {
                timestamp,
                usdValue,
                nativeValue:
                    nativePrice && !nativePrice.isZero()
                        ? usdValue.div(nativePrice)
                        : new Decimal(0),
            },
        ]
    })

/** A point with no price or no readable balance behind it is left out rather than valued at 0. */
export const valueHolding = (
    points: GridPoint[],
    caip19: string,
    asset: PricedAsset,
): HoldingBalanceHistoryPoint[] =>
    points.flatMap(({ timestamp, balances, unreadable }) => {
        const price = priceAt(asset.prices, timestamp)
        if (!price || unreadable?.has(caip19)) return []
        const amount = baseUnitsToDisplayUnits(
            balances.get(caip19) ?? new Decimal(0),
            asset.decimals,
        )
        return [{ timestamp, amount, usdValue: amount.times(price) }]
    })

const toUtcDay = (timestamp: number): string =>
    new Date(timestamp).toISOString().slice(0, 10)

const holdsNothing = (holdings: { amount: Decimal }[]): boolean =>
    holdings.every(({ amount }) => amount.isZero())

const hasServices = (ctx: ChainContext, scope: ChainScope): boolean => {
    const offered = ctx.getPeraBackend(scope).services
    return offered.has(ASSETS_SERVICE) && offered.has(PRICES_SERVICE)
}

/** `listedTokens` is the chain's token list, shared with its account reads. */
export const createEthereumBalanceHistoryOps = (
    ctx: ChainContext,
    chain: EvmChain,
    now: () => number = Date.now,
    listedTokens: ListedTokens = cachedWhitelist(chain, now),
): Required<
    Pick<
        AccountsChainAdapter,
        'fetchPortfolioHistory' | 'fetchHoldingBalanceHistory'
    >
> => {
    const caip19Of = (scope: ChainScope, assetId: string) =>
        toCaip19(assetId, scope, chain).toLowerCase()

    // The backend never answers "now": for one holding's chart, the stored
    // holdings the account screen shows make that point, valued at the spot
    // price ending a range that reaches today.
    const readHoldings = async (
        scope: ChainScope,
        addresses: string[],
        { isCounted }: { isCounted: boolean },
    ) =>
        (
            await Promise.all(
                addresses.map(accountAddress =>
                    getAccountHoldings({
                        accountAddress,
                        scope,
                        hideZeroBalance: true,
                        // The total leaves uncounted and hidden tokens out, so
                        // the portfolio does too; one token's own history is
                        // read by someone looking at that token.
                        hideUnapproved: isCounted,
                        excludeHidden: isCounted,
                    }),
                ),
            )
        )
            .flat()
            .filter(({ assetId }) => !isEvmNftAssetId(assetId))

    // The grid answers per address, so a token one account hid is dropped from
    // that account's balance and still counts for another that holds it.
    const hiddenIn = (scope: ChainScope, addresses: string[]) => {
        const { hiddenTokens } = useHiddenTokensStore.getState()
        const byAddress = new Map(
            addresses.map(address => [
                address.toLowerCase(),
                new Set(
                    hiddenAssetIdsOf(hiddenTokens, address, scope).map(id =>
                        caip19Of(scope, id),
                    ),
                ),
            ]),
        )
        return (address: string, caip19: string) =>
            byAddress.get(address)?.has(caip19) ?? false
    }

    const sumBalances = (
        scope: ChainScope,
        holdings: { assetId: string; amount: Decimal }[],
    ): Balances => {
        const balances: Balances = new Map()
        for (const { assetId, amount } of holdings) {
            const key = caip19Of(scope, assetId)
            balances.set(
                key,
                (balances.get(key) ?? new Decimal(0)).plus(amount),
            )
        }
        return balances
    }

    /** When each token (by CAIP-19) last answered 404 for its price chart. */
    const unchartedAt = new Map<string, number>()
    const isUncharted = (caip19: string): boolean => {
        const at = unchartedAt.get(caip19)
        return at !== undefined && now() - at < UNCHARTED_RETRY_MS
    }

    const priceAssets = async (
        scope: ChainScope,
        assetIdByCaip19: Map<string, string>,
        points: GridPoint[],
        period: HistoryPeriod,
        // A portfolio leaves out a token it can't price rather than fail the
        // chain; a holding's own chart is that one token, so it fails instead.
        {
            shouldSkipFailedTokens,
            limit,
        }: { shouldSkipFailedTokens: boolean; limit: ConcurrencyLimit },
        signal?: AbortSignal,
    ): Promise<Map<string, PricedAsset>> => {
        const query = {
            from: toUtcDay(points[0]!.timestamp),
            to: toUtcDay(now()),
            interval: GRIDS[period].interval,
        }
        const tokenIds = [...assetIdByCaip19.values()].filter(
            id => id !== chain.nativeAsset.assetId,
        )
        const decimals = new Map<string, number>([
            [chain.nativeAsset.assetId, chain.nativeAsset.decimals],
        ])
        const [storedAssets, storedPrices] = await Promise.all([
            tokenIds.length > 0
                ? getAssetsByIds({ assetIds: tokenIds, scope })
                : [],
            getAssetPricesByIds({
                assetIds: [...assetIdByCaip19.values()],
                scope,
            }),
        ])
        for (const asset of storedAssets) {
            decimals.set(asset.assetId, asset.decimals)
        }
        // A token held only in the past may have no local row (sold before
        // import, fresh install); dropping it would read the history low.
        const unknown = tokenIds.filter(id => !decimals.has(id))
        for (const batch of partition(unknown, ASSETS_MAX_IDS)) {
            try {
                const items = await fetchAssetItems(scope, chain, batch, signal)
                items.forEach((item, index) => {
                    if (item && item.fraction_decimals !== null) {
                        decimals.set(batch[index]!, item.fraction_decimals)
                    }
                })
            } catch (error) {
                // An abort is the deadline or a cancel, not a token to skip.
                if (!shouldSkipFailedTokens || signal?.aborted) throw error
                logger.warn('ethereum balance history: asset read failed', {
                    error,
                })
            }
        }
        // The chart is [] when no price was stored inside the window (a quiet
        // token over one day); the backend leaves the current price to us.
        const spotPrices = new Map(
            storedPrices.map(({ assetId, usdPrice }) => [assetId, usdPrice]),
        )
        const spotOnly = (assetId: string): Nullable<PriceHistoryPoint[]> => {
            const usdPrice = spotPrices.get(assetId)
            return usdPrice && !usdPrice.isZero()
                ? [{ timestamp: points[0]!.timestamp, usdPrice }]
                : null
        }
        const priced = await Promise.all(
            [...assetIdByCaip19].map(async ([caip19, assetId]) => {
                const assetDecimals = decimals.get(assetId)
                if (assetDecimals === undefined) return null
                const isSkippable =
                    shouldSkipFailedTokens &&
                    assetId !== chain.nativeAsset.assetId
                if (isSkippable && isUncharted(caip19)) {
                    const fallback = spotOnly(assetId)
                    return fallback
                        ? ([
                              caip19,
                              { decimals: assetDecimals, prices: fallback },
                          ] as const)
                        : null
                }
                // The native coin can't be skipped: without it the whole chain
                // would read as worthless.
                const chart = await limit(() =>
                    fetchPriceChartOrNotFound(
                        scope,
                        chain,
                        assetId,
                        query,
                        signal,
                    ),
                ).catch((error: unknown) => {
                    if (isNotFoundError(error)) unchartedAt.set(caip19, now())
                    if (!isSkippable || signal?.aborted) throw error
                    logger.warn('ethereum balance history: price read failed', {
                        error,
                    })
                    return undefined
                })
                if (chart === undefined) return null
                // Only a token with no chart at all is skipped for the hour: an
                // empty window (a quiet day) says nothing about a longer period.
                if (chart === null) unchartedAt.set(caip19, now())
                return [
                    caip19,
                    {
                        decimals: assetDecimals,
                        prices: chart?.length
                            ? chart
                            : (spotOnly(assetId) ?? []),
                    },
                ] as const
            }),
        )
        return new Map(priced.filter(entry => entry !== null))
    }

    const fetchPortfolioHistory: AccountsChainAdapter['fetchPortfolioHistory'] =
        async (addresses, period, scope, signal) => {
            eip155ChainIdOf(scope, chain)
            // An empty source adds nothing to the sum, so a network
            // holding nothing must not blank the chart. A just-added network
            // whose holdings haven't synced reads as empty too; the sync's
            // changed-chart refresh redraws it within a minute.
            if (!hasServices(ctx, scope)) {
                const unservedHoldings = await readHoldings(scope, addresses, {
                    isCounted: true,
                })
                return holdsNothing(unservedHoldings) ? [] : null
            }
            if (addresses.length === 0) return []
            const [listed, holdings] = await Promise.all([
                listedTokens(scope),
                readHoldings(scope, addresses, { isCounted: true }),
            ])
            const nativeCaip19 = caip19Of(scope, chain.nativeAsset.assetId)
            const assetIdByCaip19 = new Map<string, string>([
                [nativeCaip19, chain.nativeAsset.assetId],
            ])
            for (const { assetId } of listed) {
                assetIdByCaip19.set(caip19Of(scope, assetId), assetId)
            }
            // Tokens held outside the whitelist still count.
            for (const { assetId } of holdings) {
                assetIdByCaip19.set(caip19Of(scope, assetId), assetId)
            }
            const grid = await fetchGridBalances(
                scope,
                chain,
                addresses,
                [...assetIdByCaip19.keys()],
                period,
                signal,
                gatedChartRequest,
                hiddenIn(scope, addresses),
            )
            if (grid === null) return holdsNothing(holdings) ? [] : null
            if (grid.length === 0) return []
            // No "now" point: the chart ends on the total the app shows, at
            // render time, so a persisted series can't keep an old one.

            // Only what was ever held needs a chart; the native coin always
            // does, as the unit of nativeValue. An unreadable balance may have
            // been held: its price decides whether the point can be valued.
            const held = new Set([nativeCaip19])
            for (const { balances, unreadable } of grid) {
                for (const [id, amount] of balances) {
                    if (!amount.isZero()) held.add(id)
                }
                for (const id of unreadable ?? []) held.add(id)
            }
            const assets = await priceAssets(
                scope,
                new Map(
                    [...assetIdByCaip19].filter(([caip19]) => held.has(caip19)),
                ),
                grid,
                period,
                { shouldSkipFailedTokens: true, limit: gatedChartRequest },
                signal,
            )
            return valuePortfolio(grid, assets, nativeCaip19)
        }

    const fetchHoldingBalanceHistory: AccountsChainAdapter['fetchHoldingBalanceHistory'] =
        async (address, assetId, period, scope, signal) => {
            eip155ChainIdOf(scope, chain)
            if (isEvmNftAssetId(assetId) || !hasServices(ctx, scope)) return []
            const caip19 = caip19Of(scope, assetId)
            const [grid, holdings] = await Promise.all([
                fetchGridBalances(
                    scope,
                    chain,
                    [address],
                    [caip19],
                    period,
                    signal,
                    ungatedChartRequest,
                ),
                readHoldings(scope, [address], { isCounted: false }),
            ])
            const current = sumBalances(scope, holdings)
            if (!grid?.length) return []
            const points = [
                ...grid,
                {
                    timestamp: now(),
                    balances: new Map([
                        [caip19, current.get(caip19) ?? new Decimal(0)],
                    ]),
                },
            ]
            const asset = (
                await priceAssets(
                    scope,
                    new Map([[caip19, assetId]]),
                    points,
                    period,
                    {
                        shouldSkipFailedTokens: false,
                        limit: ungatedChartRequest,
                    },
                    signal,
                )
            ).get(caip19)
            return asset ? valueHolding(points, caip19, asset) : []
        }

    return { fetchPortfolioHistory, fetchHoldingBalanceHistory }
}
