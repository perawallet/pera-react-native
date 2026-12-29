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

import type { QueryClient } from '@tanstack/react-query'
import {
    fetchAndPersistAssets,
    fetchAndPersistPrices,
    findNativeAsset,
} from '@perawallet/wallet-core-assets'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import {
    DatabaseClearedError,
    openDatabaseSession,
    type DatabaseSession,
} from '@perawallet/wallet-core-database'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    createConcurrencyLimit,
    isPeraServiceUnavailableError,
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getAddedTokenIdsByAccount,
    upsertAccountChainState,
    refreshAccountHoldings,
    getAccountChainStateRow,
    getAccountHoldings,
    insertAssetHolding,
} from '../db'
// Imported directly (not via the hooks barrel) to avoid a module cycle:
// hooks/useEnsureAccountEnriched imports from this file.
import { invalidateAccountQueriesForAddresses } from '../hooks/querykeys'
import {
    accountsChainAdapters,
    type AccountStateSnapshot,
    type UnrefreshedHoldingsPart,
} from '../chain-adapter'
import {
    isEqualAccountChainState,
    useAccountChainStateStore,
} from '../store/accountChainState'
import { useHoldingsRefreshStore } from '../store/holdingsRefresh'
import { isAccountsStoreTrustedForDeletion, useAccountsStore } from '../store'
import { cleanupRemovedAccountData } from '../cleanup'
import { findAccountByAddressOn } from '../utils'

export type AccountSyncResult = {
    /** True if the chain-state row or holdings changed — drives query invalidation. */
    changed: boolean
    /** True if the holding set/amounts changed — drives asset/price re-sync. */
    holdingsChanged: boolean
    /**
     * The MINIMUM chain position across every source read, so the sync service
     * advances its checkpoint only past what it actually observed and a lagging
     * source can't permanently swallow an update. Null when the node omits it.
     */
    observedCursor: Nullable<number>
}

// On a fresh import the background sync and every balance/summary query call
// this with no chain-state row yet, firing N parallel account and holdings fetches
// that all contend on the single SQLite connection. One shared in-flight promise
// collapses them to a single pass.
const inFlight = new Map<
    string,
    {
        promise: Promise<AccountSyncResult>
        isUserRefresh: boolean
        priority: { isPriority: boolean }
    }
>()

// A chain that batches its reads lands every account's result together, on
// every scope at once, and each one is several SQLite round trips and a
// holdings diff on the JS thread. Applied two at a time across all scopes, so
// touches are handled in between; reads themselves are never held here. The
// number to revisit with on-device timings.
const MAX_CONCURRENT_APPLIES = 2
// Created on first use: specs across the repo mock the shared package without
// this export, and a module-load call would fail their import.
let applyLimit: Optional<ReturnType<typeof createConcurrencyLimit>>
const getApplyLimit = () =>
    (applyLimit ??= createConcurrencyLimit(MAX_CONCURRENT_APPLIES))

const isAccountHeld = (address: string, { chainId }: ChainScope): boolean =>
    findAccountByAddressOn(
        useAccountsStore.getState().accounts,
        chainId,
        address,
    ) !== undefined

// Another extension page can remove the account during the read, and its
// cleanup can't wait for this page's reads.
async function deleteRowsIfRemoved(
    address: string,
    scope: ChainScope,
): Promise<void> {
    if (isAccountHeld(address, scope) || !isAccountsStoreTrustedForDeletion()) {
        return
    }
    await cleanupRemovedAccountData({ accountAddress: address }).catch(
        (error: unknown) => {
            logger.warn('Removed account cleanup after a read failed', {
                error,
            })
        },
    )
}

type AccountChangeListener = (address: string, scope: ChainScope) => void
const accountChangeListeners = new Set<AccountChangeListener>()

/**
 * Told of every read that stored a changed account, whoever asked for it: the
 * next read finds that state already stored and reports nothing changed.
 */
export const subscribeToAccountChanges = (
    listener: AccountChangeListener,
): (() => void) => {
    accountChangeListeners.add(listener)
    return () => {
        accountChangeListeners.delete(listener)
    }
}

export function fetchAndPersistAccount(
    address: string,
    scope: ChainScope,
    {
        isUserRefresh = false,
        isPriority = false,
    }: {
        isUserRefresh?: boolean
        /** Someone is waiting on this read, so its save goes ahead of the background sync's. */
        isPriority?: boolean
    } = {},
): Promise<AccountSyncResult> {
    const key = `${toScopeKey(scope)}:${address}`
    const existing = inFlight.get(key)
    const isWaitedOn = isUserRefresh || isPriority
    if (existing && (!isUserRefresh || existing.isUserRefresh)) {
        if (isWaitedOn) existing.priority.isPriority = true
        return existing.promise
    }

    const priority = { isPriority: isWaitedOn }
    const session = openDatabaseSession()
    // An import candidate is read before any account holds it; its rows stay.
    const wasHeld = isAccountHeld(address, scope)
    const run = async () => {
        try {
            return await doFetchAndPersistAccount(
                address,
                scope,
                isUserRefresh,
                priority,
                session,
            )
        } finally {
            if (wasHeld) await deleteRowsIfRemoved(address, scope)
        }
    }
    // A pull can arrive during a routine read. Wait for its store writes before
    // making the forced request, and let other pulls join the same request.
    // Those writes move to the front of the apply queue, or the pull would
    // wait behind every other account's result first.
    if (existing) existing.priority.isPriority = true
    const work = existing ? existing.promise.then(run, run) : run()
    const promise = work.finally(() => {
        if (inFlight.get(key)?.promise === promise) inFlight.delete(key)
    })
    inFlight.set(key, { promise, isUserRefresh, priority })
    return promise
}

/**
 * Resolves once every account read in flight has settled, or only those of
 * `addresses`, to whether there was any. A list doesn't wait on a chain whose
 * last read failed, so that chain's retried read can outlive the screen, and
 * one left running writes into whatever database comes next.
 */
export async function settleAccountFetches(
    addresses?: readonly string[],
): Promise<boolean> {
    const reads = [...inFlight]
        .filter(
            ([key]) =>
                !addresses ||
                addresses.some(address => key.endsWith(`:${address}`)),
        )
        .map(([, { promise }]) => promise)
    await Promise.allSettled(reads)
    return reads.length > 0
}

/**
 * The home-screen reads rely on the background sync, but a freshly imported
 * account may not be picked up by the next gated tick — so fetch once when there
 * is no chain-state row yet. Deduped via `fetchAndPersistAccount`'s in-flight map,
 * so the summary and first holdings page collapse to one fetch.
 */
export async function ensureAccountFetched(
    address: string,
    scope: ChainScope,
): Promise<void> {
    const session = openDatabaseSession()
    const row = await getAccountChainStateRow({
        accountAddress: address,
        scope,
    })
    if (row) return
    try {
        // Begun before a wipe, this read must not get a session begun after it.
        session.assertOpen()
        await fetchAndPersistAccount(address, scope, { isPriority: true })
    } catch (error) {
        // Would log an address the user has just wiped.
        if (error instanceof DatabaseClearedError) return
        logger.warn('On-demand account fetch failed', {
            address,
            scope,
            error:
                error instanceof Error
                    ? { message: error.message, stack: error.stack }
                    : error,
        })
    }
}

/**
 * First-read sync for a newly added account. The gated poll won't pick one up on
 * its own — its activity predates the should-refresh checkpoint, so the backend
 * keeps answering "nothing new" — and the read-time self-heal only fetches
 * holdings, which without metadata render as zero amounts and without prices
 * contribute nothing to the portfolio. So enrich metadata and prices here too,
 * invalidating after each phase so the UI fills in as data lands.
 *
 * Always fetches, with no chain-state-row short-circuit, so a re-imported account
 * starts from fresh chain state. Failures are logged, never thrown.
 */
export async function syncAndEnrichNewAccount(
    address: string,
    scope: ChainScope,
    queryClient: QueryClient,
): Promise<void> {
    const session = openDatabaseSession()
    try {
        await fetchAndPersistAccount(address, scope, { isPriority: true })
        invalidateAccountQueriesForAddresses(queryClient, [address])

        const holdings = await getAccountHoldings({
            accountAddress: address,
            scope,
        })
        const assetIds = holdings.map(h => h.assetId)
        if (assetIds.length === 0) return

        session.assertOpen()
        // Metadata + prices in parallel; both fetchers skip already-fresh
        // assets, so overlap with the background sync stays cheap.
        await Promise.allSettled([
            fetchAndPersistAssets(assetIds, scope),
            fetchAndPersistPrices(assetIds, scope),
        ])
        invalidateAccountQueriesForAddresses(queryClient, [address])
    } catch (error) {
        if (error instanceof DatabaseClearedError) return
        logger.warn('New-account sync failed', {
            address,
            scope,
            error:
                error instanceof Error
                    ? { message: error.message, stack: error.stack }
                    : error,
        })
    }
}

// Only after a failed first read: a read that succeeds writes the native row
// itself, and seeding ahead of it would flash 0 over a funded account. The
// failure flag tells the list this zero is a placeholder, not the balance.
async function seedUnreadNetwork(
    address: string,
    scope: ChainScope,
): Promise<void> {
    const native = findNativeAsset(scope.chainId)
    if (native) {
        await insertAssetHolding({
            accountAddress: address,
            assetId: native.assetId,
            scope,
        })
    }
    const refreshStore = useHoldingsRefreshStore.getState()
    refreshStore.setHoldingsRefreshFailed(scope, address, true)
    refreshStore.setCollectiblesRefreshFailed(scope, address, true)
    refreshStore.setFirstReadFailed(scope, address, true)
}

// Read before the chain call, beside the prior row, never between the chain's
// answer and the holdings write. A failed read must not stop listed balances.
async function readAddedTokenIds(
    address: string,
    scope: ChainScope,
): Promise<readonly string[]> {
    // An opt-in chain adds on chain, so its sync tick skips the query. Only a
    // known descriptor can say so: the lookup throws for any other chain.
    if (
        getProvider().chains.has(scope.chainId) &&
        getChainDescriptor(scope.chainId).protocol.requiresAssetOptIn
    ) {
        return []
    }
    try {
        const byAccount = await getAddedTokenIdsByAccount({
            accountAddresses: [address],
            scope,
        })
        return byAccount.get(address) ?? []
    } catch (error) {
        logger.warn('Added tokens unreadable; syncing without them', {
            address,
            scope,
            error,
        })
        return []
    }
}

// A scope the backend doesn't serve leaves nothing stale until a row is kept;
// a read that failed is incomplete whatever was stored. Returns that verdict.
function reportUnrefreshed(
    address: string,
    scope: ChainScope,
    kind: 'fungible' | 'collectible',
    part: Optional<UnrefreshedHoldingsPart>,
    hasRetainedRow: boolean,
): boolean {
    if (!part) return false
    const isServiceOff = isPeraServiceUnavailableError(part.error)
    if (isServiceOff && !hasRetainedRow) return false
    // A backend that is off repeats this every tick; only a failed read is news.
    const context = {
        address,
        scope,
        kind,
        error:
            part.error instanceof Error
                ? { message: part.error.message, stack: part.error.stack }
                : part.error,
    }
    if (isServiceOff) {
        logger.debug('Account holdings partly unrefreshed', context)
    } else {
        logger.warn('Account holdings partly unrefreshed', context)
    }
    return true
}

async function doFetchAndPersistAccount(
    address: string,
    scope: ChainScope,
    isUserRefresh: boolean,
    priority: { isPriority: boolean },
    session: DatabaseSession,
): Promise<AccountSyncResult> {
    // The prior row tells the chain how large the account was at its last sync
    // (which can decide its read strategy) and feeds the changed-account diff.
    const adapter = accountsChainAdapters.get(scope.chainId)
    const [prior, addedTokenIds] = await Promise.all([
        getAccountChainStateRow({ accountAddress: address, scope }),
        readAddedTokenIds(address, scope),
    ])

    const snapshot = await adapter
        .fetchAccountState(address, scope, {
            priorChainState: prior?.chainData,
            addedTokenIds,
            isPersisted: true,
            ...(isUserRefresh && { isUserRefresh }),
        })
        .catch(async (error: unknown) => {
            if (!prior) {
                await session
                    .write(() => seedUnreadNetwork(address, scope))
                    .catch((seedError: unknown) => {
                        if (seedError instanceof DatabaseClearedError) return
                        logger.warn('Native holding seed failed', {
                            address,
                            scope,
                            error: seedError,
                        })
                    })
            }
            // Callers would log the read's own error with a wiped address.
            session.assertOpen()
            throw error
        })

    const result = await getApplyLimit()(
        () =>
            session.write(() =>
                applyAccountState(address, scope, prior, snapshot, session),
            ),
        { isPriority: () => priority.isPriority },
    )
    if (result.changed) {
        accountChangeListeners.forEach(listener => listener(address, scope))
    }
    return result
}

async function applyAccountState(
    address: string,
    scope: ChainScope,
    prior: Awaited<ReturnType<typeof getAccountChainStateRow>>,
    {
        nativeBalanceBaseUnits,
        chainState,
        holdings,
        observedCursor,
        unrefreshedHoldings,
    }: AccountStateSnapshot,
    session: DatabaseSession,
): Promise<AccountSyncResult> {
    // ASA amount changes are caught by refreshAccountHoldings below; this
    // covers the native balance and everything in chainState (opt-in counts,
    // status, authority).
    const isStateChanged =
        !prior ||
        !prior.nativeBalance.eq(nativeBalanceBaseUnits) ||
        !isEqualAccountChainState(prior.chainData, chainState)

    await upsertAccountChainState({
        accountAddress: address,
        scope,
        nativeBalance: nativeBalanceBaseUnits,
        chainData: chainState,
    })

    session.assertOpen()
    useAccountChainStateStore
        .getState()
        .setAccountChainState(scope, address, chainState)

    const fungibles = unrefreshedHoldings?.fungibles
    const collectibles = unrefreshedHoldings?.collectibles
    // `retain` only sees stored rows the read left out.
    let hasRetainedFungible = false
    let hasRetainedCollectible = false
    const holdingsChanged = await refreshAccountHoldings({
        accountAddress: address,
        holdings,
        scope,
        retain:
            unrefreshedHoldings &&
            (assetId => {
                const isCollectible = collectibles?.includes(assetId) === true
                const isFungible = fungibles?.includes(assetId) === true
                hasRetainedCollectible ||= isCollectible
                hasRetainedFungible ||= isFungible
                return (
                    isCollectible ||
                    isFungible ||
                    unrefreshedHoldings.includes(assetId)
                )
            }),
    })
    session.assertOpen()
    const refreshStore = useHoldingsRefreshStore.getState()
    refreshStore.setFirstReadFailed(scope, address, false)
    refreshStore.setHoldingsRefreshFailed(
        scope,
        address,
        reportUnrefreshed(
            address,
            scope,
            'fungible',
            fungibles,
            hasRetainedFungible,
        ),
    )
    refreshStore.setCollectiblesRefreshFailed(
        scope,
        address,
        reportUnrefreshed(
            address,
            scope,
            'collectible',
            collectibles,
            hasRetainedCollectible,
        ),
    )

    return {
        changed: isStateChanged || holdingsChanged,
        holdingsChanged,
        observedCursor,
    }
}
