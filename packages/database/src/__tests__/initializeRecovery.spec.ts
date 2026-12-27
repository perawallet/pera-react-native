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

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import type { DatabaseService } from '@perawallet/wallet-extension-platform'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    getDatabase,
    initializeDatabase,
    resetDatabase,
    type Database,
    type InitializeDatabaseOptions,
} from '../database'
import { classifyDatabaseError, DatabaseSchemaMismatchError } from '../errors'
import { runMigrations } from '../migrator'
import { createTestDatabase } from '../test-utils'

const mocks = vi.hoisted(() => ({ migrations: {} as Record<string, string> }))

vi.mock('../migrations', () => ({ migrations: mocks.migrations }))

const INITIAL = [
    'CREATE TABLE submission_attempts (id TEXT PRIMARY KEY, note TEXT)',
    'CREATE TABLE transaction_batches (id TEXT PRIMARY KEY)',
    'CREATE TABLE review_approvals (id TEXT PRIMARY KEY)',
    'CREATE TABLE account_added_tokens (asset_id TEXT PRIMARY KEY)',
    'CREATE TABLE assets_node (id TEXT)',
].join('\n--> statement-breakpoint\n')

const TAG_INITIAL = '0000_initial'
const TAG_INDEX = '0001_unique_index'

type Recovery = NonNullable<InitializeDatabaseOptions['recovery']>

describe('initializeDatabase recovery', () => {
    let teardowns: Array<() => void> = []
    let events: MigrationOutcomeEvent[] = []
    let onReset: ReturnType<typeof vi.fn<Recovery['onReset']>>
    let recovery: Recovery

    const openDatabase = (
        options?: Parameters<typeof createTestDatabase>[0],
    ): Database => {
        const { db, teardown } = createTestDatabase(options)
        teardowns.push(teardown)
        return db
    }

    // The initial schema applied, as a launch of an earlier build left it.
    const existingDatabase = async (): Promise<Database> => {
        const db = openDatabase()
        await runMigrations(db, { [TAG_INITIAL]: INITIAL })
        return db
    }

    const createService = (
        initial: Database,
        {
            hasAside = true,
            replacement = () => openDatabase(),
        }: { hasAside?: boolean; replacement?: () => Database } = {},
    ) => {
        let current = initial
        let kept: Database | undefined
        const service = {
            open: vi.fn(),
            close: vi.fn(),
            delete: vi.fn(),
            getDatabase: vi.fn(async () => current),
            ...(hasAside && {
                moveAside: vi.fn(async () => {
                    kept = current
                    current = replacement()
                }),
                restoreAside: vi.fn(async () => {
                    if (kept) current = kept
                }),
            }),
        }
        return service as typeof service & DatabaseService
    }

    const rows = (db: Database, table: string) =>
        db.values<unknown[]>(sql.raw(`SELECT * FROM ${table}`))

    beforeEach(() => {
        for (const tag of Object.keys(mocks.migrations)) {
            delete mocks.migrations[tag]
        }
        mocks.migrations[TAG_INITIAL] = INITIAL
        events = []
        setMigrationOutcomeSink(event => events.push(event))
        onReset = vi.fn<Recovery['onReset']>()
        recovery = {
            isRecoverable: error => classifyDatabaseError(error) === 'rejected',
            onReset,
        }
        resetDatabase()
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        for (const teardown of teardowns) teardown()
        teardowns = []
        resetDatabase()
    })

    describe('a cache table that fails to migrate', () => {
        it('clears the cache, keeps the preserved rows and never touches the file', async () => {
            const db = await existingDatabase()
            await db.run(sql`INSERT INTO assets_node (id) VALUES ('a'), ('a')`)
            await db.run(
                sql`INSERT INTO submission_attempts (id, note) VALUES ('1', 'kept')`,
            )
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX assets_node_id ON assets_node (id)'
            const service = createService(db)

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(db)
            expect(await rows(db, 'assets_node')).toEqual([])
            expect(await rows(db, 'submission_attempts')).toEqual([
                ['1', 'kept'],
            ])
            expect(service.moveAside).not.toHaveBeenCalled()
            expect(onReset).toHaveBeenCalledExactlyOnceWith(TAG_INDEX)
            expect(events).toEqual([
                expect.objectContaining({
                    mechanism: 'sqlite',
                    migrationId: TAG_INDEX,
                    operation: 'run',
                    outcome: 'applied',
                    counts: { changed: 1, recovered: 1 },
                }),
            ])
        })
    })

    describe('a preserved table that fails to migrate', () => {
        const duplicateAttempts = async () => {
            const db = await existingDatabase()
            await db.run(
                sql`INSERT INTO submission_attempts (id, note) VALUES ('1', 'same'), ('2', 'same')`,
            )
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX submission_attempts_note ON submission_attempts (note)'
            return db
        }

        it('rebuilds the file, carrying the rows the new schema accepts', async () => {
            const db = await duplicateAttempts()
            await db.run(
                sql`INSERT INTO account_added_tokens (asset_id) VALUES ('0xT')`,
            )
            const fresh = openDatabase()
            const service = createService(db, { replacement: () => fresh })

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(fresh)
            expect(await rows(fresh, 'account_added_tokens')).toHaveLength(1)
            expect(service.moveAside).toHaveBeenCalledOnce()
            expect(await rows(fresh, 'submission_attempts')).toHaveLength(1)
            expect(await rows(db, 'submission_attempts')).toHaveLength(2)
            expect(onReset).toHaveBeenCalledExactlyOnceWith(TAG_INDEX)
            expect(events).toEqual([
                expect.objectContaining({
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'threw',
                }),
                expect.objectContaining({
                    operation: 'rebuild',
                    outcome: 'applied',
                    counts: { seen: 3, changed: 2, failed: 1 },
                }),
            ])
        })

        it('moves the original file back and rethrows its error when the new file fails to migrate', async () => {
            const db = await duplicateAttempts()
            const service = createService(db, {
                replacement: () =>
                    openDatabase({
                        beforeExec: statement => {
                            if (statement.startsWith('CREATE TABLE')) {
                                throw new Error('fresh file refused')
                            }
                        },
                    }),
            })

            const failure = await initializeDatabase(service, {
                recovery,
            }).catch((error: unknown) => error)

            expect((failure as Error).message).not.toContain('fresh file')
            expect(service.restoreAside).toHaveBeenCalledOnce()
            expect(onReset).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events.map(e => [e.operation, e.outcome])).toEqual([
                ['run', 'failed'],
                ['rebuild', 'failed'],
            ])
            expect(events[1]).toMatchObject({ reason: 'threw' })
        })
    })

    describe('a transient failure while salvaging', () => {
        const attemptsWithDuplicates = async (
            beforeExec: (statement: string) => void,
        ) => {
            const db = openDatabase({ beforeExec })
            await runMigrations(db, { [TAG_INITIAL]: INITIAL })
            await db.run(
                sql`INSERT INTO submission_attempts (id, note) VALUES ('1', 'same'), ('2', 'same')`,
            )
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX submission_attempts_note ON submission_attempts (note)'
            return db
        }

        it('moves nothing when the user-state rows cannot be read', async () => {
            const db = await attemptsWithDuplicates(statement => {
                if (statement.includes('FROM "submission_attempts"')) {
                    throw new Error('disk I/O error')
                }
            })
            const service = createService(db)

            await expect(
                initializeDatabase(service, { recovery }),
            ).rejects.toThrow()

            expect(service.moveAside).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events.map(e => [e.operation, e.outcome])).toEqual([
                ['run', 'failed'],
                ['rebuild', 'failed'],
            ])
        })

        it('moves the original back instead of publishing a file missing its rows', async () => {
            const db = await existingDatabase()
            await db.run(
                sql`INSERT INTO submission_attempts (id, note) VALUES ('1', 'same'), ('2', 'same')`,
            )
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX submission_attempts_note ON submission_attempts (note)'
            const service = createService(db, {
                replacement: () =>
                    openDatabase({
                        beforeExec: statement => {
                            if (
                                statement.startsWith('INSERT INTO "submission')
                            ) {
                                throw new Error('database or disk is full')
                            }
                        },
                    }),
            })

            await expect(
                initializeDatabase(service, { recovery }),
            ).rejects.toThrow()

            expect(service.restoreAside).toHaveBeenCalledOnce()
            expect(onReset).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(await rows(db, 'submission_attempts')).toHaveLength(2)
            expect(events[1]).toMatchObject({
                operation: 'rebuild',
                outcome: 'failed',
            })
        })
    })

    describe('a failed rebuild', () => {
        const duplicateAttempts = async () => {
            const db = await existingDatabase()
            await db.run(
                sql`INSERT INTO submission_attempts (id, note) VALUES ('1', 'same'), ('2', 'same')`,
            )
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX submission_attempts_note ON submission_attempts (note)'
            return db
        }

        it('rethrows the original error and reports the failure when the file cannot be moved aside', async () => {
            const db = await duplicateAttempts()
            const service = createService(db)
            service.moveAside.mockRejectedValueOnce(new Error('rename failed'))

            const failure = await initializeDatabase(service, {
                recovery,
            }).catch((error: unknown) => error)

            expect((failure as Error).message).not.toContain('rename failed')
            expect(service.restoreAside).not.toHaveBeenCalled()
            expect(onReset).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events.map(e => [e.operation, e.outcome])).toEqual([
                ['run', 'failed'],
                ['rebuild', 'failed'],
            ])
        })

        it('still fails with the original error when the kept file cannot be moved back', async () => {
            const db = await duplicateAttempts()
            const service = createService(db, {
                replacement: () =>
                    openDatabase({
                        beforeExec: statement => {
                            if (statement.startsWith('CREATE TABLE')) {
                                throw new Error('fresh file refused')
                            }
                        },
                    }),
            })
            service.restoreAside.mockRejectedValueOnce(
                new Error('close failed'),
            )

            const failure = await initializeDatabase(service, {
                recovery,
            }).catch((error: unknown) => error)

            expect((failure as Error).message).not.toContain('close failed')
            expect(service.restoreAside).toHaveBeenCalledOnce()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events.map(e => [e.operation, e.outcome])).toEqual([
                ['run', 'failed'],
                ['rebuild', 'failed'],
            ])
        })

        it('keeps the rebuilt file when the reset hook throws', async () => {
            const db = await duplicateAttempts()
            const fresh = openDatabase()
            const service = createService(db, { replacement: () => fresh })
            onReset.mockRejectedValueOnce(new Error('hook failed'))

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(fresh)
            expect(service.restoreAside).not.toHaveBeenCalled()
            expect(events.at(-1)).toMatchObject({
                operation: 'rebuild',
                outcome: 'applied',
            })
        })
    })

    describe('an unreadable file', () => {
        it('is rebuilt with nothing to salvage', async () => {
            const fresh = openDatabase()
            const service = createService(openDatabase(), {
                replacement: () => fresh,
            })
            service.getDatabase.mockRejectedValueOnce(
                new Error('Error code 26: file is not a database'),
            )

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(fresh)
            expect(await rows(fresh, 'assets_node')).toEqual([])
            expect(events).toEqual([
                expect.objectContaining({
                    operation: 'run',
                    outcome: 'deferred',
                    reason: 'corrupt',
                }),
                expect.objectContaining({
                    operation: 'rebuild',
                    outcome: 'applied',
                    counts: { seen: 0, changed: 0, failed: 0 },
                }),
            ])
        })

        it('publishes nothing when a reset orphans the run during the rebuild', async () => {
            const fresh = openDatabase()
            const service = createService(openDatabase(), {
                replacement: () => fresh,
            })
            let release!: (db: Database) => void
            service.getDatabase
                .mockRejectedValueOnce(new Error('file is not a database'))
                .mockImplementationOnce(
                    () =>
                        new Promise<Database>(resolve => {
                            release = resolve
                        }),
                )

            const run = initializeDatabase(service, { recovery })
            await vi.waitFor(() => expect(release).toBeDefined())
            resetDatabase()
            release(fresh)
            await run

            expect(() => getDatabase()).toThrow('Database not initialized')
        })
    })

    describe('a schema this build cannot migrate', () => {
        it('rebuilds over a schema newer than the bundled one and reports it', async () => {
            const db = await existingDatabase()
            await db.run(
                sql`INSERT INTO __drizzle_migrations (tag, created_at) VALUES ('0009_future', 0)`,
            )
            const fresh = openDatabase()
            const service = createService(db, { replacement: () => fresh })

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(fresh)
            expect(events[0]).toMatchObject({
                operation: 'run',
                outcome: 'refused',
                reason: 'schema-newer',
            })
            expect(events[1]).toMatchObject({
                operation: 'rebuild',
                outcome: 'applied',
            })
        })

        it('keeps a host that cannot move the file aside running on a newer schema', async () => {
            const db = await existingDatabase()
            await db.run(
                sql`INSERT INTO __drizzle_migrations (tag, created_at) VALUES ('0009_future', 0)`,
            )
            const service = createService(db, { hasAside: false })

            await initializeDatabase(service, { recovery })

            expect(getDatabase()).toBe(db)
            expect(events).toEqual([
                expect.objectContaining({
                    operation: 'run',
                    outcome: 'refused',
                    reason: 'schema-newer',
                }),
            ])
        })

        it('reports reordered tags as diverged', async () => {
            mocks.migrations[TAG_INDEX] = 'CREATE TABLE extra (id TEXT)'
            const db = openDatabase()
            await db.run(sql`
                CREATE TABLE __drizzle_migrations (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    tag TEXT NOT NULL UNIQUE,
                    created_at INTEGER NOT NULL
                )
            `)
            await db.run(
                sql`INSERT INTO __drizzle_migrations (tag, created_at) VALUES (${TAG_INDEX}, 0), (${TAG_INITIAL}, 0)`,
            )
            const service = createService(db, { hasAside: false })

            await expect(
                initializeDatabase(service, { recovery }),
            ).rejects.toBeInstanceOf(DatabaseSchemaMismatchError)

            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events[0]).toMatchObject({
                outcome: 'refused',
                reason: 'schema-diverged',
            })
        })
    })

    describe('a transient failure', () => {
        it('clears nothing, moves nothing and leaves no handle', async () => {
            let isArmed = false
            const db = openDatabase({
                beforeExec: statement => {
                    if (
                        isArmed &&
                        statement.startsWith('CREATE UNIQUE INDEX')
                    ) {
                        throw new Error('database or disk is full')
                    }
                },
            })
            await runMigrations(db, { [TAG_INITIAL]: INITIAL })
            await db.run(sql`INSERT INTO assets_node (id) VALUES ('a')`)
            mocks.migrations[TAG_INDEX] =
                'CREATE UNIQUE INDEX assets_node_id ON assets_node (id)'
            isArmed = true
            const service = createService(db)

            await expect(
                initializeDatabase(service, { recovery }),
            ).rejects.toMatchObject({
                cause: { message: 'database or disk is full' },
            })

            expect(await rows(db, 'assets_node')).toEqual([['a']])
            expect(service.moveAside).not.toHaveBeenCalled()
            expect(onReset).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
            expect(events).toEqual([
                expect.objectContaining({
                    operation: 'run',
                    outcome: 'failed',
                    reason: 'threw',
                }),
            ])
        })
    })

    describe('a failure while opening the file', () => {
        it('moves nothing for a transient error, whatever the policy says', async () => {
            const service = createService(openDatabase())
            service.getDatabase.mockRejectedValueOnce(
                new Error('unable to open database file'),
            )

            await expect(
                initializeDatabase(service, {
                    recovery: { ...recovery, isRecoverable: () => true },
                }),
            ).rejects.toThrow('unable to open database file')

            expect(service.moveAside).not.toHaveBeenCalled()
            expect(() => getDatabase()).toThrow('Database not initialized')
        })

        it('moves nothing for an error it cannot classify, since no rows were read to salvage', async () => {
            const service = createService(openDatabase())
            service.getDatabase.mockRejectedValueOnce(
                new Error('attempt to write a readonly database'),
            )

            await expect(
                initializeDatabase(service, { recovery }),
            ).rejects.toThrow('readonly database')

            expect(service.moveAside).not.toHaveBeenCalled()
            expect(onReset).not.toHaveBeenCalled()
        })
    })

    describe('an up-to-date launch', () => {
        it('reports the first run and nothing on the next', async () => {
            const service = createService(openDatabase())

            await initializeDatabase(service, { recovery })
            await initializeDatabase(service, { recovery })

            expect(events).toEqual([
                expect.objectContaining({
                    operation: 'run',
                    outcome: 'applied',
                    counts: { changed: 1, recovered: 0 },
                }),
            ])
        })
    })
})
