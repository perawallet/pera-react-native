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

import { describe, test, expect, beforeEach, afterEach } from 'vitest'
import { QueryClient } from '@tanstack/react-query'
import { sql } from 'drizzle-orm'
import {
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    toScopeKey,
    type LegacyNetwork,
} from '@perawallet/wallet-core-chain-contract'
import {
    shouldClearCustomCache,
    clearCustomNetworkCache,
    NETWORK_PARTITIONED_TABLES,
} from '../clearCustomNetworkCache'

describe('shouldClearCustomCache', () => {
    const base = {
        algodUrl: 'http://a:4001',
        indexerUrl: 'http://a:8980',
        genesisHash: 'HASH_A',
        genesisId: 'g',
    }

    test('first configuration clears nothing — there is no prior chain', () => {
        expect(shouldClearCustomCache(undefined, base)).toBe(false)
    })

    test('a changed genesis hash means a different chain, so clear', () => {
        expect(
            shouldClearCustomCache(base, { ...base, genesisHash: 'HASH_B' }),
        ).toBe(true)
    })

    test('a host change on the SAME chain must not clear', () => {
        const rehosted = {
            ...base,
            algodUrl: 'http://b:4001',
            indexerUrl: 'http://b:8980',
        }

        expect(shouldClearCustomCache(base, rehosted)).toBe(false)
    })

    test('a token change must not clear', () => {
        const retokened = { ...base, algodToken: 'x' }

        expect(shouldClearCustomCache(base, retokened)).toBe(false)
    })
})

describe('clearCustomNetworkCache', () => {
    let db: Database
    let teardown: () => void
    let queryClient: QueryClient

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        queryClient = new QueryClient()
    })

    afterEach(() => {
        teardown()
    })

    const storedValue = (network: LegacyNetwork) =>
        toScopeKey({ chainId: 'algorand', networkId: network } as const)

    test('lists every table that has a scope column', async () => {
        const rows = await db.values<[string]>(sql`
            SELECT m.name FROM sqlite_master m, pragma_table_info(m.name) c
            WHERE m.type = 'table' AND c.name = 'scope'
        `)

        expect(rows.map(([name]) => name).sort()).toEqual(
            [...NETWORK_PARTITIONED_TABLES].sort(),
        )
    })

    test('deletes custom-scope rows from all thirteen network-partitioned tables, leaving other networks untouched', async () => {
        const custom = storedValue('custom')
        const testnet = storedValue('testnet')
        // `transactions` and `submission_attempts` key on `id` alone, so each
        // network's row needs its own id.
        await db.run(sql`
            INSERT INTO asset_prices (asset_id, scope, usd_price, updated_at)
            VALUES ('1', ${custom}, '1.23', 1), ('1', ${testnet}, '1.23', 1)
        `)
        await db.run(sql`
            INSERT INTO asset_price_misses (asset_id, scope, attempted_at)
            VALUES ('1', ${custom}, 1), ('1', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO assets_node (asset_id, scope, updated_at)
            VALUES ('1', ${custom}, 1), ('1', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO assets_pera (asset_id, scope, updated_at)
            VALUES ('1', ${custom}, 1), ('1', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO account_asset_holdings (account_address, asset_id, scope, updated_at)
            VALUES ('ADDR', '1', ${custom}, 1), ('ADDR', '1', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO account_added_tokens (account_address, scope, asset_id, added_at)
            VALUES ('ADDR', ${custom}, '1', 1), ('ADDR', ${testnet}, '1', 1)
        `)
        await db.run(sql`
            INSERT INTO account_chain_state (account_address, scope, native_balance, chain_data, updated_at)
            VALUES ('ADDR', ${custom}, '0', '{}', 1), ('ADDR', ${testnet}, '0', '{}', 1)
        `)
        await db.run(sql`
            INSERT INTO account_transactions (account_address, transaction_id, scope, round_time)
            VALUES ('ADDR', 'TX', ${custom}, 1), ('ADDR', 'TX', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO transactions (id, scope, tx_type, sender, fee, chain_data, updated_at)
            VALUES ('TX_CUSTOM', ${custom}, 'pay', 'SENDER', '1000', '{}', 1),
                   ('TX_TESTNET', ${testnet}, 'pay', 'SENDER', '1000', '{}', 1)
        `)
        await db.run(sql`
            INSERT INTO name_cache (address, scope, updated_at)
            VALUES ('ADDR', ${custom}, 1), ('ADDR', ${testnet}, 1)
        `)
        await db.run(sql`
            INSERT INTO submission_attempts (id, scope, tx_ids_json, flow, status, created_at)
            VALUES ('ATTEMPT_CUSTOM', ${custom}, '[]', 'send', 'open', 1),
                   ('ATTEMPT_TESTNET', ${testnet}, '[]', 'send', 'open', 1)
        `)
        await db.run(sql`
            INSERT INTO transaction_batches (id, batch_id, scope, sender, approval_token, payload_json, tx_ids_json, position, outcome, created_at, updated_at)
            VALUES ('BATCH_CUSTOM', 'b', ${custom}, 'A', 't', '{}', '[]', 0, 'running', 1, 1),
                   ('BATCH_TESTNET', 'b', ${testnet}, 'B', 't', '{}', '[]', 0, 'running', 1, 1)
        `)
        await db.run(sql`
            INSERT INTO review_approvals (id, scope, transactions_json, created_at)
            VALUES ('APPROVAL_CUSTOM', ${custom}, '[]', 1),
                   ('APPROVAL_TESTNET', ${testnet}, '[]', 1)
        `)

        await clearCustomNetworkCache(queryClient, 'algorand', db)

        expect(NETWORK_PARTITIONED_TABLES).toHaveLength(13)
        for (const table of NETWORK_PARTITIONED_TABLES) {
            const customRows = await db.values<[number]>(
                sql`SELECT 1 FROM ${sql.raw(table)} WHERE scope = ${custom}`,
            )
            const otherRows = await db.values<[number]>(
                sql`SELECT 1 FROM ${sql.raw(table)} WHERE scope = ${testnet}`,
            )
            expect([table, customRows]).toEqual([table, []])
            expect([table, otherRows]).toEqual([table, [[1]]])
        }
    })

    test("leaves another chain's custom network alone", async () => {
        const algorandCustom = storedValue('custom')
        const ethereumCustom = toScopeKey({
            chainId: 'ethereum',
            networkId: 'custom',
        } as const)
        await db.run(sql`
            INSERT INTO asset_prices (asset_id, scope, usd_price, updated_at)
            VALUES ('1', ${algorandCustom}, '1.23', 1), ('1', ${ethereumCustom}, '1.23', 1)
        `)
        const ethereumKey = [
            'accounts',
            'balance',
            {
                address: '0xADDR',
                scope: { chainId: 'ethereum', networkId: 'custom' } as const,
            },
        ]
        queryClient.setQueryData(ethereumKey, { value: 1 })

        await clearCustomNetworkCache(queryClient, 'algorand', db)

        const rows = await db.values<[string]>(
            sql`SELECT scope FROM asset_prices`,
        )
        expect(rows).toEqual([[ethereumCustom]])
        expect(queryClient.getQueryData(ethereumKey)).toEqual({ value: 1 })
    })

    test('removes cached query results scoped to the custom network, leaving other networks and unrelated domains untouched', async () => {
        const customAccountKey = [
            'accounts',
            'balance',
            {
                address: 'ADDR',
                scope: {
                    chainId: 'algorand',
                    networkId: 'custom',
                } as const,
            },
        ]
        const testnetAccountKey = [
            'accounts',
            'balance',
            {
                address: 'ADDR',
                scope: {
                    chainId: 'algorand',
                    networkId: 'testnet',
                } as const,
            },
        ]
        const customAssetKey = [
            'assets',
            'prices',
            'usd',
            {
                assetIDs: ['1'],
                scope: {
                    chainId: 'algorand',
                    networkId: 'custom',
                } as const,
            },
        ]
        const customTransactionKey = [
            'transactions',
            'history',
            {
                accountAddress: 'ADDR',
                scope: {
                    chainId: 'algorand',
                    networkId: 'custom',
                } as const,
            },
        ]
        const customNameKey = [
            'names',
            'address',
            {
                address: 'ADDR',
                scope: {
                    chainId: 'algorand',
                    networkId: 'custom',
                } as const,
            },
        ]
        const unrelatedDomainKey = [
            'card',
            {
                scope: {
                    chainId: 'algorand',
                    networkId: 'custom',
                } as const,
            },
        ]

        queryClient.setQueryData(customAccountKey, { value: 1 })
        queryClient.setQueryData(testnetAccountKey, { value: 2 })
        queryClient.setQueryData(customAssetKey, { value: 3 })
        queryClient.setQueryData(customTransactionKey, { value: 4 })
        queryClient.setQueryData(customNameKey, { value: 5 })
        queryClient.setQueryData(unrelatedDomainKey, { value: 6 })

        await clearCustomNetworkCache(queryClient, 'algorand', db)

        expect(queryClient.getQueryData(customAccountKey)).toBeUndefined()
        expect(queryClient.getQueryData(customAssetKey)).toBeUndefined()
        expect(queryClient.getQueryData(customTransactionKey)).toBeUndefined()
        expect(queryClient.getQueryData(customNameKey)).toBeUndefined()
        expect(queryClient.getQueryData(testnetAccountKey)).toEqual({
            value: 2,
        })
        // Outside the four network-partitioned domains: left for the caller,
        // not this function's concern.
        expect(queryClient.getQueryData(unrelatedDomainKey)).toEqual({
            value: 6,
        })
    })
})
