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
    queryKeyReferencesScope,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { HistoryPeriod } from '@perawallet/wallet-core-shared'
import type { AccountAddress } from '../models'
import type { AccountHoldingSource } from '../db'
import type { Query, QueryClient, QueryKey } from '@tanstack/react-query'

export const MODULE_PREFIX = 'accounts'

export const isAccountQuery = (queryKey: QueryKey): boolean =>
    queryKey[0] === MODULE_PREFIX

type AccountBalancesQueryKeyFilters = {
    hideZeroBalance?: boolean
    keepZeroNative?: boolean
    hideNfts?: boolean
    hideZeroBalanceNfts?: boolean
    excludeAssetTypes?: string[]
    assetIds?: string[]
}

export const getAccountBalancesQueryKey = (
    address: string,
    scope: ChainScope,
    filters?: AccountBalancesQueryKeyFilters,
) => {
    return [MODULE_PREFIX, 'balance', { address, scope, filters }]
}

export const getAccountSummaryQueryKey = (
    address: string,
    scope: ChainScope,
) => [MODULE_PREFIX, 'summary', { address, scope }]

// Network-agnostic by design (see `getAccountFundedNetworks`), but keyed on the
// active scope so the entry refetches once a newly selected network syncs.
// The `{ address }` payload keeps it inside the sync tick's scoped invalidation;
// `chainId` keeps EVM chains, which share one address, apart.
export const getAccountFundedNetworksQueryKey = (
    address: string,
    chainId: ChainId,
    scope: ChainScope,
) => [MODULE_PREFIX, 'funded-networks', { address, chainId, scope }]

// One `{ address, scope }` element per source, so the address- and
// scope-scoped invalidations reach the key through any of its sources.
export const getAccountHoldingsPageQueryKey = (
    sources: readonly AccountHoldingSource[],
    params?: {
        filters?: AccountBalancesQueryKeyFilters
        sortMode?: string
        search?: string
    },
): unknown[] => [
    MODULE_PREFIX,
    'holdings-page',
    ...sources.map(({ address, scope }) => ({ address, scope })),
    { ...params },
]

// One `{ address, scope }` element per source keeps the key inside the sync
// tick's address-scoped invalidation, as for the holdings page.
export const getAccountHeldAssetsQueryKey = (
    sources: readonly AccountHoldingSource[],
): unknown[] => [
    MODULE_PREFIX,
    'held-assets',
    ...sources.map(({ address, scope }) => ({ address, scope })),
]

// One `{ address, scope }` element per address keeps the key inside the sync
// tick's address-scoped invalidation, as for the holdings page.
export const getFavoritedHoldingsQueryKey = (
    addresses: readonly string[],
    scope: ChainScope,
    limit: number,
): unknown[] => [
    MODULE_PREFIX,
    'favorited-holdings',
    ...addresses.map(address => ({ address, scope })),
    { limit },
]

// One `{ address, scope }` element per address keeps the key inside the sync
// tick's address-scoped invalidation, as for the holdings page.
export const getHeldAssetDetailsQueryKey = (
    addresses: readonly string[],
    scope: ChainScope,
    params: { kind: string; maxAssetIds?: number },
): unknown[] => [
    MODULE_PREFIX,
    'held-asset-details',
    ...addresses.map(address => ({ address, scope })),
    { ...params },
]

export const getAccountAddedTokensQueryKey = (
    sources: readonly AccountHoldingSource[],
): unknown[] => [
    MODULE_PREFIX,
    'added-tokens',
    ...sources.map(({ address, scope }) => ({ address, scope })),
]

// One `{ address, scope }` element per source keeps the key inside the sync
// tick's address-scoped invalidation, as for the holdings page.
export const getAccountCollectiblesQueryKey = (
    sources: readonly AccountHoldingSource[],
    params?: {
        sortMode?: string
        search?: string
        includeZeroBalance?: boolean
    },
): unknown[] => [
    MODULE_PREFIX,
    'collectibles',
    ...sources.map(({ address, scope }) => ({ address, scope })),
    { ...params },
]

export const getAccountBalancesHistoryQueryKey = (
    addresses: AccountAddress[],
    period: HistoryPeriod,
    scope: ChainScope,
) => [MODULE_PREFIX, 'balance-history', { period, addresses, scope }]

/**
 * Wealth chart-history key guard. Deliberately excludes the per-account asset
 * balance-history key (['accounts','assets','balance-history',…]).
 */
export const isAccountBalancesHistoryQuery = (queryKey: QueryKey): boolean =>
    queryKey[0] === MODULE_PREFIX && queryKey[1] === 'balance-history'

export const getOnChainAccountStateQueryKey = (
    address: string,
    scope: ChainScope,
) => [MODULE_PREFIX, 'on-chain-account-state', { address, scope }]

// The { address } payload keeps this key inside the sync tick's scoped
// invalidation, so a newly acquired asset reorders the gallery on the next sync.
export const getHoldingAcquisitionOrderQueryKey = (
    address: string,
    scope: ChainScope,
) => [MODULE_PREFIX, 'holding-acquisition-order', { address, scope }]

export const getDelegatedAddressesQueryKey = (
    address: string,
    scope: ChainScope,
) => [MODULE_PREFIX, 'delegated-addresses', { address, scope }]

export const getAssetHoldersQueryKey = (assetId: string, scope: ChainScope) => [
    MODULE_PREFIX,
    'asset-holders',
    { assetId, scope },
]

export const getAccountAssetBalanceHistoryQueryKey = (
    scope: ChainScope,
    account_address: string,
    asset_id: string,
    period: HistoryPeriod,
) => [
    MODULE_PREFIX,
    'assets',
    'balance-history',
    { period, scope, asset_id, account_address },
]

export const getInvalidateAccountBalancesPredicate = (query: Query) =>
    query.queryKey.length >= 2 &&
    query.queryKey.at(0) === MODULE_PREFIX &&
    query.queryKey.at(1) === 'balance'

/**
 * The holdings page is read from SQLite with `staleTime: Infinity`, so a write
 * that changes what the read returns — including one made by another module,
 * e.g. the favorite flag the sort keys off — has to invalidate it explicitly.
 */
export const getInvalidateAccountHoldingsPredicate = (query: Query) =>
    query.queryKey.length >= 2 &&
    query.queryKey.at(0) === MODULE_PREFIX &&
    query.queryKey.at(1) === 'holdings-page'

// Object-payload fields naming a single account. Scalar only: the plural
// `addresses` aggregate (balance-history) is deliberately excluded so
// multi-account keys keep being invalidated, not evicted.
const SINGLE_ACCOUNT_FIELDS = ['address', 'account_address'] as const

/**
 * True when any element of the key names a target account. Scans every element
 * rather than assuming a fixed shape: most keys hold the address in an object
 * payload at index 2 (`address`), the asset balance-history key at index 3
 * (`account_address`), and a bare address segment (`[..., address]`) is matched
 * too. The `MODULE_PREFIX` gate at the call sites scopes this to account keys,
 * and a 58-char address won't collide with a literal path segment.
 */
const queryKeyTargetsAccount = (
    queryKey: QueryKey,
    targets: Set<string>,
): boolean =>
    queryKey.some(part => {
        if (typeof part === 'string') return targets.has(part)
        if (typeof part !== 'object' || part === null) return false
        const payload = part as Record<string, unknown>
        return SINGLE_ACCOUNT_FIELDS.some(field => {
            const value = payload[field]
            return typeof value === 'string' && targets.has(value)
        })
    })

/** The account lists that read SQLite whole, each keyed by its sources. */
export type AccountListQueryKind = 'holdings-page' | 'collectibles'

/**
 * Re-reads one kind of account list for the given addresses and nothing else:
 * a list filling in after a chain's late read must not reload the summary,
 * totals and charts that share the address (an EVM address spans chains).
 */
export function invalidateAccountListQueriesForAddresses(
    queryClient: QueryClient,
    kind: AccountListQueryKind,
    addresses: string[],
): void {
    if (addresses.length === 0) return
    const targets = new Set(addresses)
    void queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
            queryKey[0] === MODULE_PREFIX &&
            queryKey[1] === kind &&
            queryKeyTargetsAccount(queryKey, targets),
    })
}

export function invalidateAccountQueries(queryClient: QueryClient): void {
    void queryClient.invalidateQueries({
        predicate: query => query.queryKey[0] === MODULE_PREFIX,
    })
}

const isAccountChartQuery = (queryKey: QueryKey): boolean =>
    isAccountBalancesHistoryQuery(queryKey) ||
    (queryKey[0] === MODULE_PREFIX &&
        queryKey[1] === 'assets' &&
        queryKey[2] === 'balance-history')

/**
 * The account queries of one network, for a change that only touched it, such
 * as its prices. Charts are left out unless `includeCharts`: on an EVM chain
 * one chart refetch is several backend reads.
 */
export function invalidateAccountQueriesForScope(
    queryClient: QueryClient,
    scope: ChainScope,
    { includeCharts }: { includeCharts: boolean },
): void {
    void queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
            isAccountQuery(queryKey) &&
            queryKeyReferencesScope(queryKey, scope) &&
            (includeCharts || !isAccountChartQuery(queryKey)),
    })
}

// Multi-account aggregate keys (balance-history) hold the address list in a
// plural `addresses` payload field; a match means the aggregate covers at
// least one target account.
const queryKeyTargetsAccountAggregate = (
    queryKey: QueryKey,
    targets: Set<string>,
): boolean =>
    queryKey.some(part => {
        if (typeof part !== 'object' || part === null) return false
        const { addresses } = part as Record<string, unknown>
        return (
            Array.isArray(addresses) &&
            addresses.some(
                address => typeof address === 'string' && targets.has(address),
            )
        )
    })

/**
 * Scoped variant of {@link invalidateAccountQueries}: invalidates only the
 * account queries whose key payload targets one of the given addresses.
 *
 * The per-address query keys carry a single-account address in their object
 * payload (`{ address }` for balance/summary/holdings-page/…, `account_address`
 * for asset balance-history), so the sync service can refresh just the accounts
 * that changed this tick instead of re-reading every mounted account query.
 *
 * `includeMultiAccountKeys` adds the multi-account aggregates (the wealth-chart
 * balance-history) whose `addresses` intersect the targets, for a refresh that
 * must show a send at once. `includeCharts: false` leaves every chart out, for
 * the sync tick: an account that changes every block would otherwise reload
 * its charts each tick, and the price pass refreshes them on its own schedule.
 */
export function invalidateAccountQueriesForAddresses(
    queryClient: QueryClient,
    addresses: string[],
    options?: { includeMultiAccountKeys?: boolean; includeCharts?: boolean },
): void {
    if (addresses.length === 0) return
    const targets = new Set(addresses)
    const includeMultiAccountKeys = options?.includeMultiAccountKeys ?? false
    const includeCharts = options?.includeCharts ?? true
    void queryClient.invalidateQueries({
        predicate: ({ queryKey }) =>
            queryKey[0] === MODULE_PREFIX &&
            (includeCharts || !isAccountChartQuery(queryKey)) &&
            (queryKeyTargetsAccount(queryKey, targets) ||
                (includeMultiAccountKeys &&
                    queryKeyTargetsAccountAggregate(queryKey, targets))),
    })
}

/**
 * Every chart that covers one of the given accounts: its asset charts and the
 * multi-account charts (overview, portfolio) whose `addresses` include it. A
 * chart still loading finishes: restarting it on each refresh could keep a
 * slow chart for a busy account from ever finishing.
 */
export function invalidateAccountChartsForAddresses(
    queryClient: QueryClient,
    addresses: string[],
): void {
    if (addresses.length === 0) return
    const targets = new Set(addresses)
    void queryClient.invalidateQueries(
        {
            predicate: ({ queryKey }) =>
                isAccountChartQuery(queryKey) &&
                (queryKeyTargetsAccount(queryKey, targets) ||
                    queryKeyTargetsAccountAggregate(queryKey, targets)),
        },
        { cancelRefetch: false },
    )
}

/**
 * Evicts (not just invalidates) the cached account queries for the given
 * addresses. Used on account removal: invalidate would leave the gone account's
 * datasets (e.g. a 5k-row holdings page) sitting in cache until gcTime, where
 * the periodic sync's broad invalidations keep re-marking them stale. Removing
 * them frees the memory and stops that churn. Keys without a single-account
 * payload (e.g. multi-account balance-history) are left for the caller to
 * refresh.
 */
export function removeAccountQueriesForAddresses(
    queryClient: QueryClient,
    addresses: string[],
): void {
    if (addresses.length === 0) return
    const targets = new Set(addresses)
    queryClient.removeQueries({
        predicate: query =>
            query.queryKey[0] === MODULE_PREFIX &&
            queryKeyTargetsAccount(query.queryKey, targets),
    })
}
