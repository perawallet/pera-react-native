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

import { type Query } from '@tanstack/react-query'
import {
    isAccountBalancesHistoryQuery,
    isAccountQuery,
} from '@perawallet/wallet-core-accounts'
import {
    isAssetPriceHistoryQuery,
    isAssetQuery,
} from '@perawallet/wallet-core-assets'
import { isTransactionQuery } from '@perawallet/wallet-core-transactions'
import { isCardQuery } from '@perawallet/wallet-core-card'
import { isBlockchainQuery } from '@perawallet/wallet-core-blockchain'
import { isLoginQuery } from '@perawallet/wallet-core-passwords'

export const shouldDehydrateQuery = (query: Query): boolean => {
    if (query.state.status !== 'success') return false

    let verdict: 'persist' | 'never' | undefined
    let path = ''
    for (const segment of query.queryKey) {
        if (typeof segment !== 'string') break
        path = path === '' ? segment : `${path}/${segment}`
        verdict = QUERY_PREFIX_POLICY[path] ?? verdict
    }
    // Don't persist DB-backed queries — SQLite is the source of truth.
    // Card queries are excluded too: their responses can carry KYC
    // PII that must never land in the unencrypted disk cache.
    // Blockchain queries are indexer/algod-backed, and the raw byte fields
    // they carry are what crashed on once round-tripped through
    // disk. Both consumers degrade acceptably without a disk copy: Transaction
    // Details falls back to the mapped SQLite row (losing only the indexer
    // enrichment), and the group list renders empty until the fetch lands.
    // Login queries are excluded for the same reason as Card: domain and
    // username are sealed on purpose, so the set of services a person holds
    // logins for must never land in the unencrypted disk cache.
    if (
        isAccountQuery(query.queryKey) ||
        isAssetQuery(query.queryKey) ||
        isTransactionQuery(query.queryKey) ||
        isCardQuery(query.queryKey) ||
        isBlockchainQuery(query.queryKey) ||
        isLoginQuery(query.queryKey)
    ) {
        return false
    }
    return query.state.status === 'success'
}

const LEGACY_NAME_PREFIX = 'nfd'
const NAME_PREFIX = 'names'

// Queries persisted as 'nfd' hydrate under a key nothing reads, so every
// name row would start pending until the batch queue re-reads SQLite.
export const withLegacyNameQueryKeys = (persister: Persister): Persister => ({
    ...persister,
    restoreClient: async () => {
        const client = await persister.restoreClient()
        if (!client) return client
        return {
            ...client,
            clientState: {
                ...client.clientState,
                queries: client.clientState.queries.map(query => {
                    if (query.queryKey[0] !== LEGACY_NAME_PREFIX) return query
                    const queryKey = [NAME_PREFIX, ...query.queryKey.slice(1)]
                    return { ...query, queryKey, queryHash: hashKey(queryKey) }
                }),
            },
        }
    },
})
