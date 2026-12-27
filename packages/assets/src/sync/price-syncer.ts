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
    upsertAssetPrices,
    getStaleOrMissingPriceAssetIds,
    recordPriceMisses,
    clearPriceMisses,
    deleteAssetPrices,
    getAssetPricesByIds,
    getPriceMissAssetIds,
    type AssetPriceRow,
} from '../db'

import {
    toScopeKey,
    type AssetRef,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { openDatabaseSession } from '@perawallet/wallet-core-database'
import {
    isChainRefusedError,
    partition,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { assetsAdapterFor, type AssetPriceAnswer } from '../chain-adapter'
import type { Decimal } from 'decimal.js'

const PRICE_FETCH_CONCURRENCY = 5

const toRows = (prices: AssetPriceAnswer[]): AssetPriceRow[] =>
    prices.flatMap(({ assetRef, usdPrice, usdChange24hPercent }) =>
        usdPrice === null
            ? []
            : [{ assetId: assetRef.assetId, usdPrice, usdChange24hPercent }],
    )

// Below the sync service's 60 s price-resync cadence so the periodic pass
// always refreshes, while the overlapping enrichment/post-submission callers
// (which have no gate of their own) dedupe against it. Gates the native-asset
// fetch and the other batches alike.
const PRICE_CACHE_TTL_MS = 30_000
// Ids the price source returned no price for never get a price row, so the
// TTL gate alone would refetch them on every pass forever. Misses are
// persisted per id+scope (asset_price_misses) and retried on this slower
// cadence — durable across any portfolio size, unlike the capped in-memory
// map this replaced, which thrashed on large accounts and let every
// priceless id refetch every minute (PERA JS-thread saturation incident).
const PRICE_MISS_RETRY_MS = 10 * 60 * 1000

// Sharing one in-flight pass per scope keeps a switch-triggered pileup of
// whole-wallet passes (the sync tick, refreshAccounts) from running the
// (whole-wallet-sized) stale gate several times over. Size alone
// doesn't prove a list is whole-wallet — the per-account enrichment callers
// can clear this on a single 300-asset account — so a pass is only joined
// when the in-flight one covers every arriving id. Otherwise a fresh import
// would await a pass that never saw its ids (and the reverse would let a
// per-account pass stamp the wallet-wide lastPriceSyncAt gate). Small lists
// are targeted enrichments and stay independent.
const WHOLE_WALLET_PASS_MIN_IDS = 256
type InFlightPricePass = { ids: Set<string>; pass: Promise<PricePassResult> }

/**
 * `hasChanges` is false when no price row was added, removed or given another
 * value: a price stored again as it was only moves its age. `nativeFailure` is set when other prices
 * were saved but the native asset's request failed, so the pass isn't complete.
 */
export type PricePassResult = { hasChanges: boolean; nativeFailure?: unknown }

const isSameDecimal = (a: Optional<Decimal>, b: Optional<Decimal>): boolean =>
    a === undefined || b === undefined ? a === b : a.eq(b)

// Compared as numbers: the same price can arrive written another way.
const hasPriceChange = (
    stored: AssetPriceRow[],
    rows: AssetPriceRow[],
): boolean => {
    const storedById = new Map(stored.map(price => [price.assetId, price]))
    return rows.some(row => {
        const old = storedById.get(row.assetId)
        return (
            !old ||
            !old.usdPrice.eq(row.usdPrice) ||
            !isSameDecimal(old.usdChange24hPercent, row.usdChange24hPercent)
        )
    })
}

// Keyed by the scope key, not the scope: a fresh scope object per call
// would never hit the map, so concurrent passes would stop sharing.
const inFlightWholeWalletPasses = new Map<ChainScopeKey, InFlightPricePass>()

export function fetchAndPersistPrices(
    assetIds: string[],
    scope: ChainScope,
): Promise<PricePassResult> {
    if (assetIds.length < WHOLE_WALLET_PASS_MIN_IDS) {
        return runPricePass(assetIds, scope)
    }

    const key = toScopeKey(scope)
    const inFlight = inFlightWholeWalletPasses.get(key)
    if (inFlight && assetIds.every(id => inFlight.ids.has(id))) {
        return inFlight.pass
    }

    const pass = runPricePass(assetIds, scope).finally(() => {
        if (inFlightWholeWalletPasses.get(key)?.pass === pass) {
            inFlightWholeWalletPasses.delete(key)
        }
    })
    // First large pass in wins the shareable slot; a concurrent non-covered
    // pass runs unregistered rather than evicting it.
    if (!inFlight) {
        inFlightWholeWalletPasses.set(key, {
            ids: new Set(assetIds),
            pass,
        })
    }
    return pass
}

async function runPricePass(
    assetIds: string[],
    scope: ChainScope,
): Promise<PricePassResult> {
    if (assetIds.length === 0) return { hasChanges: false }
    const adapter = assetsAdapterFor(scope)
    const nativeId = adapter.getNativeAsset().assetId
    const ref = (assetId: string): AssetRef => ({
        chainId: scope.chainId,
        assetId,
    })

    const session = openDatabaseSession()
    const nonNativeIds = assetIds.filter(id => id !== nativeId)
    const staleIds = await getStaleOrMissingPriceAssetIds({
        assetIds: nonNativeIds,
        scope,
        ttlMs: PRICE_CACHE_TTL_MS,
        missRetryMs: PRICE_MISS_RETRY_MS,
    })
    const batches = partition(staleIds, adapter.maxPriceIdsPerRequest)

    // Priced in its own call, outside the throttled batches and the miss gate,
    // so neither failure sinks the other.
    let nativeSkippedFresh = false
    let isNativePriced = false
    let hasChanges = false
    const nativeResult = await Promise.allSettled([
        (async () => {
            const staleNative = await getStaleOrMissingPriceAssetIds({
                assetIds: [nativeId],
                scope,
                ttlMs: PRICE_CACHE_TTL_MS,
            })
            if (staleNative.length === 0) {
                nativeSkippedFresh = true
                isNativePriced = true
                return
            }

            const prices = await adapter.getPrices([ref(nativeId)], scope)
            if (prices.length === 0) return
            const rows = toRows(prices)
            await session.write(async () => {
                const stored = await getAssetPricesByIds({
                    assetIds: [nativeId],
                    scope,
                })
                session.assertOpen()
                await upsertAssetPrices({ prices: rows, scope })
                if (hasPriceChange(stored, rows)) hasChanges = true
            })
            isNativePriced = rows.length > 0
        })(),
    ])

    // Throttle PRICE_FETCH_CONCURRENCY at a time to avoid flooding the API
    // when an account holds hundreds of assets on first load.
    const batchResults: PromiseSettledResult<void>[] = []
    for (let i = 0; i < batches.length; i += PRICE_FETCH_CONCURRENCY) {
        session.assertOpen()
        const slice = batches.slice(i, i + PRICE_FETCH_CONCURRENCY)
        const sliceResults = await Promise.allSettled(
            slice.map(async batch => {
                const prices = await adapter.getPrices(batch.map(ref), scope)
                const unpricedIds = prices
                    .filter(p => p.usdPrice === null)
                    .map(p => p.assetRef.assetId)
                const rows = toRows(prices)
                const pricedIds = new Set(rows.map(p => p.assetId))
                const hitIds = batch.filter(id => pricedIds.has(id))
                const answeredIds = new Set([...pricedIds, ...unpricedIds])
                const unansweredIds = batch.filter(id => !answeredIds.has(id))
                await session.write(async () => {
                    // One "no price" answer may be a passing fault at the source.
                    // A second, a miss retry later, means the old price is dead.
                    // Read here, not before the request: another pass may have
                    // recorded the same fault, or a price, meanwhile.
                    const lostIds = await getPriceMissAssetIds({
                        assetIds: unpricedIds,
                        scope,
                        olderThanMs: PRICE_MISS_RETRY_MS,
                    })
                    // A miss next to a stored price must stand for a "no price"
                    // answer, so an id left unanswered records none there.
                    const stored = await getAssetPricesByIds({
                        assetIds: batch,
                        scope,
                    })
                    session.assertOpen()
                    const storedIds = new Set(stored.map(p => p.assetId))
                    const missedIds = [
                        ...unpricedIds,
                        ...unansweredIds.filter(id => !storedIds.has(id)),
                    ]
                    // A source that prices nothing at all is down, not saying
                    // each token lost its price: wait for it to price one.
                    const isSourcePricing = isNativePriced || rows.length > 0
                    const deadIds = isSourcePricing
                        ? lostIds.filter(id => storedIds.has(id))
                        : []
                    if (deadIds.length > 0) {
                        await deleteAssetPrices({ assetIds: deadIds, scope })
                        session.assertOpen()
                        hasChanges = true
                    }
                    if (missedIds.length > 0) {
                        await recordPriceMisses({ assetIds: missedIds, scope })
                        session.assertOpen()
                    }
                    if (hitIds.length > 0) {
                        await clearPriceMisses({ assetIds: hitIds, scope })
                        session.assertOpen()
                    }
                    await upsertAssetPrices({ prices: rows, scope })
                    if (hasPriceChange(stored, rows)) hasChanges = true
                })
            }),
        )
        batchResults.push(...sliceResults)
    }

    // A fresh-skip did no work, so it must not count as a success when
    // deciding whether the whole pass failed.
    const results = nativeSkippedFresh
        ? batchResults
        : [...nativeResult, ...batchResults]

    // Re-throw if all batches failed
    const allFailed = results.every(r => r.status === 'rejected')
    if (allFailed && results.length > 0) {
        const reasons = (results as PromiseRejectedResult[]).map(r => r.reason)
        // Kept recognisable, so the sync logs a refused chain as expected.
        if (reasons.every(isChainRefusedError)) throw reasons[0]
        throw new Error('All price sync batches failed')
    }
    const [native] = nativeResult
    return native.status === 'rejected'
        ? { hasChanges, nativeFailure: native.reason }
        : { hasChanges }
}
