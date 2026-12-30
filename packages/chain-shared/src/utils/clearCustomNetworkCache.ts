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

import { sql } from 'drizzle-orm'
import type { QueryClient, QueryKey } from '@tanstack/react-query'
import {
    CUSTOM_NETWORK_ID,
    toScopeKey,
    queryKeyReferencesScope,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import type { Optional } from '@perawallet/wallet-core-shared'
import type { CustomNodeGenesis } from '../custom-node'

/**
 * Keyed on genesis hash, NOT URL: the same chain behind a new host (LAN address
 * change, container restart) keeps its cache, while a different chain must not —
 * otherwise two chains' rows mix under the single `custom` partition. First
 * configuration returns false; there's nothing cached yet.
 */
export const shouldClearCustomCache = (
    previous: Optional<Pick<CustomNodeGenesis, 'genesisHash'>>,
    next: Pick<CustomNodeGenesis, 'genesisHash'>,
): boolean =>
    previous !== undefined && previous.genesisHash !== next.genesisHash

const customScopeOf = (chainId: ChainId): ChainScope => ({
    chainId,
    networkId: CUSTOM_NETWORK_ID,
})

// Every table partitioned by a `scope` column, across the domain packages that
// own them. Named as literal SQL rather than imported Drizzle schemas: those
// packages all depend on `chain-shared`, so importing back would cycle. A spec
// compares this list against the migrated schema, so a new table fails a test.
export const NETWORK_PARTITIONED_TABLES = [
    'account_asset_holdings',
    'account_added_tokens',
    'account_chain_state',
    'assets_node',
    'assets_pera',
    'asset_prices',
    'asset_price_misses',
    'transactions',
    'account_transactions',
    'name_cache',
    'submission_attempts',
    'transaction_batches',
    'review_approvals',
] as const

/**
 * Each domain's `MODULE_PREFIX`, duplicated here for the same cycle reason as the
 * table list. Unlike that list, a stale entry fails SILENTLY — a missed eviction,
 * not a SQL error — so this is exported and each domain package carries a test
 * asserting its own prefix is a member. A rename then fails a test in the package
 * doing the renaming.
 *
 * Reach isn't exactly "packages with a DB table": `currencies`' `nativeUsdPrice`
 * nests under `'assets'` for cache locality, so it's swept too. Fine — it's still
 * per-network price data.
 */
export const NETWORK_PARTITIONED_QUERY_MODULES: ReadonlySet<string> = new Set([
    'accounts',
    'assets',
    'transactions',
    'names',
])

const queryKeyTargetsCustomNetwork = (
    queryKey: QueryKey,
    scope: ChainScope,
): boolean => {
    const [modulePrefix] = queryKey
    if (
        typeof modulePrefix !== 'string' ||
        !NETWORK_PARTITIONED_QUERY_MODULES.has(modulePrefix)
    ) {
        return false
    }

    return queryKeyReferencesScope(queryKey, scope)
}

/**
 * Deletes every DB row and query-cache entry scoped to `chainId`'s `custom` slot.
 *
 * Call only when {@link shouldClearCustomCache} says the chain identity changed
 * — never on first configuration, never for a host-only edit of the same chain.
 */
export const clearCustomNetworkCache = async (
    queryClient: QueryClient,
    chainId: ChainId,
    db: Database = getDatabase(),
): Promise<void> => {
    const customScope = customScopeOf(chainId)
    const scopeKey = toScopeKey(customScope)
    for (const table of NETWORK_PARTITIONED_TABLES) {
        await db.run(
            sql`DELETE FROM ${sql.raw(table)} WHERE scope = ${scopeKey}`,
        )
    }

    queryClient.removeQueries({
        predicate: query =>
            queryKeyTargetsCustomNetwork(query.queryKey, customScope),
    })
}
