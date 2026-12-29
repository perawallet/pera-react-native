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

import { afterEach, describe, it, expect, vi } from 'vitest'
import { sql, type SQL } from 'drizzle-orm'
import { SQLiteSyncDialect } from 'drizzle-orm/sqlite-core'
import { createTestDatabase } from '../test-utils'
import {
    PHISHING_LIST_TABLES,
    RESET_PRESERVED_TABLES,
    clearDatabase,
} from '../database'
import {
    type Database,
    DatabaseClearedError,
    migrations,
    openDatabaseSession,
    resumeDatabaseSessions,
    runMigrations,
    suspendDatabaseSessions,
} from '../index'
import { forEachWriteChunk } from '../chunkedWrite'

describe('clearDatabase', () => {
    afterEach(() => {
        vi.restoreAllMocks()
        vi.useRealTimers()
        resumeDatabaseSessions()
    })

    const withRows = async (
        options: Parameters<typeof createTestDatabase>[0] = {},
    ) => {
        const test = createTestDatabase(options)
        for (const table of ['first', 'second', 'third']) {
            await test.db.run(sql.raw(`CREATE TABLE ${table} (id INTEGER)`))
            await test.db.run(sql.raw(`INSERT INTO ${table} VALUES (1)`))
        }
        const rowCounts = async () => {
            const counts: number[] = []
            for (const table of ['first', 'second', 'third']) {
                const rows = await test.db.all(
                    sql.raw(`SELECT * FROM ${table}`),
                )
                counts.push(rows.length)
            }
            return counts
        }
        return { ...test, rowCounts }
    }

    // Fails the delete of each named table with its own error object.
    const failDeletes = (db: Database, failures: Record<string, Error>) => {
        const run = db.run.bind(db)
        vi.spyOn(db, 'run').mockImplementation((async (
            query: Parameters<Database['run']>[0],
        ) => {
            const text = new SQLiteSyncDialect().sqlToQuery(query as SQL).sql
            const table = /DELETE FROM "(.+)"/.exec(text)?.[1]
            if (table && failures[table]) throw failures[table]
            return run(query)
        }) as Database['run'])
    }

    it('empties the other tables when one fails, then rejects with that error', async () => {
        const { db, teardown, rowCounts } = await withRows()
        try {
            const failure = new Error('second is broken')
            failDeletes(db, { second: failure })

            await expect(clearDatabase(db)).rejects.toBe(failure)

            expect(await rowCounts()).toEqual([0, 1, 0])
        } finally {
            teardown()
        }
    })

    it('rejects with the first failure when two tables fail', async () => {
        const { db, teardown } = await withRows()
        try {
            const first = new Error('first is broken')
            failDeletes(db, { first, third: new Error('third is broken') })

            await expect(clearDatabase(db)).rejects.toBe(first)
        } finally {
            teardown()
        }
    })

    it('starts no further table once a failure has taken too long', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const { db, teardown, rowCounts } = await withRows({
            beforeExec: statement => {
                if (!statement.startsWith('DELETE FROM "first"')) return
                now += 2000
                throw new Error('database is locked')
            },
        })
        try {
            await expect(clearDatabase(db)).rejects.toThrow()

            expect(await rowCounts()).toEqual([1, 1, 1])
        } finally {
            teardown()
        }
    })

    it('does not count the time spent before the first failure', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const { db, teardown, rowCounts } = await withRows({
            beforeExec: statement => {
                if (statement.startsWith('DELETE FROM "first"')) now += 5000
                if (statement.startsWith('DELETE FROM "second"')) {
                    throw new Error('second is broken')
                }
            },
        })
        try {
            await expect(clearDatabase(db)).rejects.toThrow()

            expect(await rowCounts()).toEqual([0, 1, 0])
        } finally {
            teardown()
        }
    })

    it('puts no time limit on a clear that has not failed', async () => {
        let now = 0
        vi.spyOn(Date, 'now').mockImplementation(() => now)
        const { db, teardown, rowCounts } = await withRows({
            beforeExec: () => {
                now += 5000
            },
        })
        try {
            await clearDatabase(db)

            expect(await rowCounts()).toEqual([0, 0, 0])
        } finally {
            teardown()
        }
    })

    it('stops before the next table once it may not continue', async () => {
        const { db, teardown, rowCounts } = await withRows()
        try {
            let asked = 0

            await clearDatabase(db, { canContinue: () => asked++ === 0 })

            expect(await rowCounts()).toEqual([0, 1, 1])
        } finally {
            teardown()
        }
    })

    it('keeps the phishing lists among the tables a recovery reset preserves', () => {
        expect(RESET_PRESERVED_TABLES).toEqual(
            expect.arrayContaining([...PHISHING_LIST_TABLES]),
        )
        expect(PHISHING_LIST_TABLES).toEqual([
            'phishing_list_domains',
            'phishing_list_addresses',
        ])
    })

    it('does not wait forever for a write that never ends', async () => {
        vi.useFakeTimers()
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            await db.run(sql`INSERT INTO accounts (address) VALUES ('A')`)
            void openDatabaseSession().write(() => new Promise(() => {}))

            const cleared = clearDatabase(db)
            await vi.advanceTimersByTimeAsync(5000)
            await cleared

            expect(await db.all(sql`SELECT * FROM accounts`)).toEqual([])
        } finally {
            teardown()
        }
    })

    it('stops a write in chunks at the chunk it had reached', async () => {
        const { db, teardown } = createTestDatabase()
        const written: number[] = []
        try {
            const write = forEachWriteChunk(
                [1, 2],
                async ([row]) => {
                    await clearDatabase(db)
                    written.push(row)
                },
                1,
            )

            await expect(write).rejects.toThrow(DatabaseClearedError)
            expect(written).toEqual([1])
        } finally {
            teardown()
        }
    })

    it('refuses sessions while another page wipes, until it is over or takes too long', () => {
        vi.useFakeTimers()
        const canWrite = () => {
            try {
                openDatabaseSession().assertOpen()
                return true
            } catch {
                return false
            }
        }

        suspendDatabaseSessions()
        expect(canWrite()).toBe(false)
        resumeDatabaseSessions()
        expect(canWrite()).toBe(true)

        suspendDatabaseSessions()
        vi.advanceTimersByTime(60_000)
        expect(canWrite()).toBe(true)
    })
    it('deletes all rows from user tables', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            await db.run(sql`CREATE TABLE assets (id INTEGER)`)
            await db.run(
                sql`INSERT INTO accounts (address) VALUES ('A'), ('B')`,
            )
            await db.run(sql`INSERT INTO assets (id) VALUES (1), (2), (3)`)

            await clearDatabase(db)

            const accounts = await db.all(sql`SELECT * FROM accounts`)
            const assets = await db.all(sql`SELECT * FROM assets`)
            expect(accounts).toHaveLength(0)
            expect(assets).toHaveLength(0)
        } finally {
            teardown()
        }
    })

    it('keeps the connection usable afterwards (no close/reopen)', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            await db.run(sql`INSERT INTO accounts (address) VALUES ('A')`)

            await clearDatabase(db)

            // Same connection must still accept writes/reads.
            await db.run(sql`INSERT INTO accounts (address) VALUES ('C')`)
            const accounts = await db.all(sql`SELECT * FROM accounts`)
            expect(accounts).toHaveLength(1)
        } finally {
            teardown()
        }
    })

    it('refuses a write whose session began before the clear, and only that one', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            const insert = async (address: string) => {
                await db.run(sql`INSERT INTO accounts VALUES (${address})`)
            }
            const before = openDatabaseSession()

            await clearDatabase(db)

            await expect(before.write(() => insert('OLD'))).rejects.toThrow(
                DatabaseClearedError,
            )
            await openDatabaseSession().write(() => insert('NEW'))
            expect(await db.values(sql`SELECT * FROM accounts`)).toEqual([
                ['NEW'],
            ])
        } finally {
            teardown()
        }
    })

    it('waits for a write already under way, then deletes what it saved', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            let resume = () => {}
            const written = openDatabaseSession().write(async () => {
                await new Promise<void>(resolve => {
                    resume = resolve
                })
                await db.run(sql`INSERT INTO accounts VALUES ('OLD')`)
            })

            const cleared = clearDatabase(db)
            await new Promise(resolve => setTimeout(resolve, 5))
            resume()
            await Promise.all([written, cleared])

            expect(await db.all(sql`SELECT * FROM accounts`)).toEqual([])
        } finally {
            teardown()
        }
    })

    it('preserves the __drizzle_migrations table so migrations are not re-run', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(
                sql`CREATE TABLE __drizzle_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, tag TEXT NOT NULL UNIQUE, created_at INTEGER NOT NULL)`,
            )
            await db.run(
                sql`INSERT INTO __drizzle_migrations (tag, created_at) VALUES ('0000_initial', 1)`,
            )
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            await db.run(sql`INSERT INTO accounts (address) VALUES ('A')`)

            await clearDatabase(db)

            const migrations = await db.all(
                sql`SELECT * FROM __drizzle_migrations`,
            )
            const accounts = await db.all(sql`SELECT * FROM accounts`)
            expect(migrations).toHaveLength(1)
            expect(accounts).toHaveLength(0)
        } finally {
            teardown()
        }
    })

    it('leaves the tables it is told to keep', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await db.run(sql`CREATE TABLE accounts (address TEXT)`)
            await db.run(sql`CREATE TABLE ledger (id TEXT)`)
            await db.run(sql`INSERT INTO accounts (address) VALUES ('A')`)
            await db.run(sql`INSERT INTO ledger (id) VALUES ('L')`)

            await clearDatabase(db, { keep: ['ledger'] })

            expect(await db.all(sql`SELECT * FROM accounts`)).toHaveLength(0)
            expect(await db.all(sql`SELECT * FROM ledger`)).toHaveLength(1)
        } finally {
            teardown()
        }
    })

    it('keeps the submission ledger, its running batches, their approvals, the tokens added by hand and the phishing lists through a recovery reset', async () => {
        const { db, teardown } = createTestDatabase()
        try {
            await runMigrations(db, migrations)
            await db.run(
                sql`INSERT INTO submission_attempts (id, scope, tx_ids_json, flow, status, created_at) VALUES ('a', 'ethereum/mainnet', '[]', 'batch', 'submitted', 1)`,
            )
            await db.run(
                sql`INSERT INTO transaction_batches (id, batch_id, scope, sender, approval_token, payload_json, tx_ids_json, position, outcome, created_at, updated_at) VALUES ('b', 'id', 'ethereum/mainnet', '0xA', 't', '{}', '[]', 0, 'running', 1, 1)`,
            )
            await db.run(
                sql`INSERT INTO review_approvals (id, scope, transactions_json, created_at) VALUES ('t', 'ethereum/mainnet', '[]', 1)`,
            )
            await db.run(
                sql`INSERT INTO account_added_tokens (account_address, scope, asset_id, added_at) VALUES ('0xA', 'ethereum/mainnet', '0xT', 1)`,
            )
            await db.run(
                sql`INSERT INTO phishing_list_domains (source, generation, kind, domain) VALUES ('metamask', 1, 'deny', 'phish.example')`,
            )
            await db.run(
                sql`INSERT INTO phishing_list_addresses (source, generation, address) VALUES ('mew-darklist', 1, '0x00000000000000000000000000000000000000aa')`,
            )

            await clearDatabase(db, { keep: RESET_PRESERVED_TABLES })

            expect(
                await db.all(sql`SELECT * FROM submission_attempts`),
            ).toHaveLength(1)
            expect(
                await db.all(sql`SELECT * FROM transaction_batches`),
            ).toHaveLength(1)
            expect(
                await db.all(sql`SELECT * FROM review_approvals`),
            ).toHaveLength(1)
            expect(
                await db.all(sql`SELECT * FROM account_added_tokens`),
            ).toHaveLength(1)
            expect(
                await db.all(sql`SELECT * FROM phishing_list_domains`),
            ).toHaveLength(1)
            expect(
                await db.all(sql`SELECT * FROM phishing_list_addresses`),
            ).toHaveLength(1)
        } finally {
            teardown()
        }
    })
})
