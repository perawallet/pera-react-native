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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    clearDatabase,
    DatabaseClearedError,
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { historyChainAdapters } from '../../history-adapter'
import {
    fixtureChainDataOf,
    fixtureHistoryAdapter,
} from '../../__tests__/fixture-chain-data'
import type {
    TransactionHistoryItem,
    TransactionHistoryResult,
} from '../../models/types'

const mocks = vi.hoisted(() => ({ db: undefined as unknown as Database }))

vi.mock('@perawallet/wallet-core-database', async importActual => ({
    ...(await importActual<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => mocks.db,
}))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    findAccountByAddressOn: () => ({ id: 'held' }),
    useAccountsStore: { getState: () => ({ accounts: [] }) },
}))

import {
    getSentToAddresses,
    getTransactionHistory,
    upsertTransactions,
} from '../../db'
import { fetchAndPersistTransactions } from '../transaction-syncer'

const ADDRESS = 'ACCT1'
const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
const DEFAULT_PAGE_SIZE = 25

const makeTx = (round: number): TransactionHistoryItem => ({
    id: `TX${round}`,
    txType: 'pay',
    sender: ADDRESS,
    assetSender: null,
    receiver: 'RECEIVER_ADDR',
    confirmedRound: round,
    status: 'confirmed',
    roundTime: 1_700_000_000 + round,
    fee: new Decimal(1000),
    chainData: fixtureChainDataOf(),
    amount: new Decimal(1),
    asset: null,
    interpretedMeaning: null,
    balanceImpacts: [],
})

describe('fetchAndPersistTransactions over a migrated database', () => {
    let teardown: () => void
    let onChain: TransactionHistoryItem[]
    let failingOffset: number | undefined
    let requests: number
    let clearsOnPage: boolean
    let maxPageSize: number

    // Newest first, like the backend. The cursor carries offset and page size.
    const pageAt = async (
        offset: number,
        limit: number,
    ): Promise<TransactionHistoryResult> => {
        requests++
        if (clearsOnPage) await clearDatabase(mocks.db)
        if (offset === failingOffset) throw new Error('rate limited')
        const end = offset + Math.min(limit, maxPageSize)
        return {
            transactions: onChain.slice(offset, end),
            pagination: {
                hasNextPage: end < onChain.length,
                hasPreviousPage: offset > 0,
                nextUrl: end < onChain.length ? `${end}:${limit}` : null,
                previousUrl: null,
                totalFetched: limit,
            },
            currentRound: 0,
        }
    }

    const addTransactions = (count: number) => {
        for (let i = 0; i < count; i++) {
            onChain.unshift(makeTx(onChain.length + 1))
        }
    }

    const cachedIds = async (accountAddress = ADDRESS) =>
        (
            await getTransactionHistory({
                accountAddress,
                scope,
                limit: 5000,
            })
        ).map(tx => tx.id)

    beforeEach(async () => {
        const result = createTestDatabase()
        mocks.db = result.db
        teardown = result.teardown
        onChain = []
        failingOffset = undefined
        requests = 0
        clearsOnPage = false
        maxPageSize = 100
        await runMigrations(mocks.db, migrations)
        historyChainAdapters.register(
            fixtureHistoryAdapter({
                fetchHistory: ({ limit = DEFAULT_PAGE_SIZE }) =>
                    pageAt(0, limit),
                fetchMoreHistory: ({ url }) => {
                    const [offset, limit] = url.split(':').map(Number)
                    return pageAt(offset, limit)
                },
            }),
        )
    })

    afterEach(() => {
        teardown()
        historyChainAdapters.reset()
    })

    it('saves nothing from a read the database was cleared under', async () => {
        addTransactions(3)
        const sync = fetchAndPersistTransactions(ADDRESS, scope)
        await clearDatabase(mocks.db)

        await expect(sync).rejects.toThrow(DatabaseClearedError)
        expect(await cachedIds()).toEqual([])
    })

    it('asks for no further page once the database was cleared', async () => {
        addTransactions(1)
        await fetchAndPersistTransactions(ADDRESS, scope)
        addTransactions(30)
        maxPageSize = 10
        requests = 0
        clearsOnPage = true

        await expect(
            fetchAndPersistTransactions(ADDRESS, scope),
        ).rejects.toThrow(DatabaseClearedError)

        expect(requests).toBe(1)
        expect(await cachedIds()).toEqual([])
    })

    it('stores every transaction that arrived since the last sync', async () => {
        addTransactions(10)
        await fetchAndPersistTransactions(ADDRESS, scope)
        addTransactions(260)

        await fetchAndPersistTransactions(ADDRESS, scope)

        expect(await cachedIds()).toEqual(onChain.map(tx => tx.id))
    })

    it('leaves no gap when a sync stops part-way', async () => {
        addTransactions(10)
        await fetchAndPersistTransactions(ADDRESS, scope)
        const cachedBefore = await cachedIds()
        addTransactions(260)
        failingOffset = 100

        await expect(
            fetchAndPersistTransactions(ADDRESS, scope),
        ).rejects.toThrow('rate limited')
        expect(await cachedIds()).toEqual(cachedBefore)

        failingOffset = undefined
        await fetchAndPersistTransactions(ADDRESS, scope)
        expect(await cachedIds()).toEqual(onChain.map(tx => tx.id))
    })

    it('stops at the first page that reaches the cached history', async () => {
        addTransactions(400)
        await fetchAndPersistTransactions(ADDRESS, scope)
        addTransactions(5)
        requests = 0

        await fetchAndPersistTransactions(ADDRESS, scope)

        expect(requests).toBe(1)
    })

    it('keeps only the newest rows of a gap too large to close, with no hole below them', async () => {
        onChain = [{ ...makeTx(1), receiver: 'PAID_BEFORE' }]
        await fetchAndPersistTransactions(ADDRESS, scope)
        await upsertTransactions({
            items: onChain,
            accountAddress: 'ACCT2',
            scope,
        })
        addTransactions(200)
        maxPageSize = 10
        requests = 0

        await fetchAndPersistTransactions(ADDRESS, scope)

        expect(requests).toBe(10)
        expect(await cachedIds()).toEqual(
            onChain.slice(0, 100).map(tx => tx.id),
        )
        expect(await cachedIds('ACCT2')).toEqual(['TX1'])
        expect(
            await getSentToAddresses({ scope, senders: [ADDRESS] }),
        ).toContain('PAID_BEFORE')
    })

    it('keeps the cached rows when the last allowed page reaches them', async () => {
        addTransactions(10)
        await fetchAndPersistTransactions(ADDRESS, scope)
        addTransactions(95)
        maxPageSize = 10

        await fetchAndPersistTransactions(ADDRESS, scope)

        expect(await cachedIds()).toEqual(onChain.map(tx => tx.id))
    })

    it('stores one page, not the whole history, on a first sync', async () => {
        addTransactions(400)

        await fetchAndPersistTransactions(ADDRESS, scope)

        expect(await cachedIds()).toEqual(
            onChain.slice(0, DEFAULT_PAGE_SIZE).map(tx => tx.id),
        )
    })
})
