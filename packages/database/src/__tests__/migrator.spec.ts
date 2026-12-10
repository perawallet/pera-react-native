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

import { describe, it, expect, afterEach, vi } from 'vitest'
import { sql } from 'drizzle-orm'
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core'
import { DatabaseSchemaMismatchError } from '../errors'
import {
    runMigrations,
    type MigrationConfig,
    type MigrationRecovery,
} from '../migrator'
import { createTestDatabase } from '../test-utils'

const sqliteMaster = sqliteTable('sqlite_master', {
    type: text('type'),
    name: text('name'),
    tblName: text('tbl_name'),
    rootpage: integer('rootpage'),
    sqlDef: text('sql'),
})

const drizzleMigrationsTable = sqliteTable('__drizzle_migrations', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tag: text('tag').notNull().unique(),
    createdAt: integer('created_at').notNull(),
})

describe('runMigrations', () => {
    let teardown: () => void

    afterEach(() => {
        teardown?.()
    })

    it('creates the migrations tracking table', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td

        const emptyMigrations: MigrationConfig = {}

        await runMigrations(db, emptyMigrations)

        const tables = await db
            .select({ name: sqliteMaster.name })
            .from(sqliteMaster)
            .where(
                sql`${sqliteMaster.type} = 'table' AND ${sqliteMaster.name} = '__drizzle_migrations'`,
            )
            .all()

        expect(tables).toHaveLength(1)
    })

    it('applies pending migrations', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td

        const migrations: MigrationConfig = {
            '0000_test':
                'CREATE TABLE test_table (id TEXT PRIMARY KEY, name TEXT)',
        }

        await runMigrations(db, migrations)

        const tables = await db
            .select({ name: sqliteMaster.name })
            .from(sqliteMaster)
            .where(
                sql`${sqliteMaster.type} = 'table' AND ${sqliteMaster.name} = 'test_table'`,
            )
            .all()

        expect(tables).toHaveLength(1)
    })

    it('announces an upgrade only when earlier migrations exist and more are pending', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td
        const first: MigrationConfig = {
            '0000_test': 'CREATE TABLE test_table (id TEXT PRIMARY KEY)',
        }
        const onFreshInstall = vi.fn()
        const onUpgrade = vi.fn()
        const onUpToDate = vi.fn()

        await runMigrations(db, first, { onUpgradeStart: onFreshInstall })
        await runMigrations(
            db,
            {
                ...first,
                '0001_test': 'ALTER TABLE test_table ADD COLUMN n TEXT',
            },
            { onUpgradeStart: onUpgrade },
        )
        await runMigrations(
            db,
            {
                ...first,
                '0001_test': 'ALTER TABLE test_table ADD COLUMN n TEXT',
            },
            { onUpgradeStart: onUpToDate },
        )

        expect(onFreshInstall).not.toHaveBeenCalled()
        expect(onUpgrade).toHaveBeenCalledTimes(1)
        expect(onUpToDate).not.toHaveBeenCalled()
    })

    it('reports how many migrations it applied', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td
        const first: MigrationConfig = {
            '0000_first': 'CREATE TABLE first_table (id TEXT PRIMARY KEY)',
        }
        const both: MigrationConfig = {
            ...first,
            '0001_second': 'CREATE TABLE second_table (id TEXT PRIMARY KEY)',
        }

        const initial = await runMigrations(db, first)
        const upgrade = await runMigrations(db, both)
        const upToDate = await runMigrations(db, both)

        expect(initial).toEqual({ applied: 1, recovered: 0 })
        expect(upgrade).toEqual({ applied: 1, recovered: 0 })
        expect(upToDate).toEqual({ applied: 0, recovered: 0 })
    })

    it('does not re-apply already applied migrations', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td

        const migrations: MigrationConfig = {
            '0000_test':
                'CREATE TABLE test_table (id TEXT PRIMARY KEY, name TEXT)',
        }

        await runMigrations(db, migrations)
        await runMigrations(db, migrations)

        const applied = await db
            .select({ tag: drizzleMigrationsTable.tag })
            .from(drizzleMigrationsTable)
            .all()

        expect(applied).toHaveLength(1)
    })

    it('rolls back a partially failed migration so a retry can apply it cleanly', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td

        const broken: MigrationConfig = {
            '0000_broken': [
                'CREATE TABLE partial_table (id TEXT PRIMARY KEY)',
                'THIS IS NOT VALID SQL',
            ].join('\n--> statement-breakpoint\n'),
        }

        await expect(runMigrations(db, broken)).rejects.toThrow()

        // Nothing half-applied: neither the table nor the tag row survives.
        const tables = await db
            .select({ name: sqliteMaster.name })
            .from(sqliteMaster)
            .where(
                sql`${sqliteMaster.type} = 'table' AND ${sqliteMaster.name} = 'partial_table'`,
            )
            .all()
        expect(tables).toHaveLength(0)

        const applied = await db
            .select({ tag: drizzleMigrationsTable.tag })
            .from(drizzleMigrationsTable)
            .all()
        expect(applied).toHaveLength(0)

        // The corrected migration under the same tag applies cleanly on retry.
        const fixed: MigrationConfig = {
            '0000_broken': 'CREATE TABLE partial_table (id TEXT PRIMARY KEY)',
        }
        await runMigrations(db, fixed)

        const tablesAfter = await db
            .select({ name: sqliteMaster.name })
            .from(sqliteMaster)
            .where(
                sql`${sqliteMaster.type} = 'table' AND ${sqliteMaster.name} = 'partial_table'`,
            )
            .all()
        expect(tablesAfter).toHaveLength(1)
    })

    it('applies multiple migrations in order', async () => {
        const { db, teardown: td } = createTestDatabase()
        teardown = td

        const migrations: MigrationConfig = {
            '0000_first': 'CREATE TABLE first_table (id TEXT PRIMARY KEY)',
            '0001_second': 'CREATE TABLE second_table (id TEXT PRIMARY KEY)',
        }

        await runMigrations(db, migrations)

        const tables = await db
            .select({ name: sqliteMaster.name })
            .from(sqliteMaster)
            .where(
                sql`${sqliteMaster.type} = 'table' AND ${sqliteMaster.name} LIKE '%_table'`,
            )
            .all()

        expect(tables.map(t => t.name).sort()).toEqual([
            'first_table',
            'second_table',
        ])
    })

    describe('applied tag check', () => {
        const BUNDLED: MigrationConfig = {
            '0000_first': 'CREATE TABLE first_table (id TEXT PRIMARY KEY)',
            '0001_second': 'CREATE TABLE second_table (id TEXT PRIMARY KEY)',
        }

        const seedTags = async (
            db: Parameters<typeof runMigrations>[0],
            tags: string[],
        ) => {
            await runMigrations(db, {})
            for (const tag of tags) {
                await db.run(
                    sql`INSERT INTO __drizzle_migrations (tag, created_at) VALUES (${tag}, 0)`,
                )
            }
        }

        const expectMismatch = async (
            tags: string[],
            mismatch: 'newer' | 'diverged',
            migrations: MigrationConfig = BUNDLED,
        ) => {
            const { db, teardown: td } = createTestDatabase()
            teardown = td
            await seedTags(db, tags)

            const failure = await runMigrations(db, migrations).catch(
                (error: unknown) => error,
            )

            expect(failure).toBeInstanceOf(DatabaseSchemaMismatchError)
            expect((failure as DatabaseSchemaMismatchError).mismatch).toBe(
                mismatch,
            )
            // Nothing was applied: no new tag row and no new table.
            const rows = await db
                .select({ tag: drizzleMigrationsTable.tag })
                .from(drizzleMigrationsTable)
                .orderBy(drizzleMigrationsTable.id)
                .all()
            expect(rows.map(row => row.tag)).toEqual(tags)
            const created = await db.all(
                sql`SELECT name FROM sqlite_master WHERE name LIKE '%_table'`,
            )
            expect(created).toHaveLength(0)
        }

        it('refuses a tag newer than every bundled one', async () => {
            await expectMismatch(
                ['0000_first', '0001_second', '0002_future'],
                'newer',
            )
        })

        it('treats any applied tag as newer when nothing is bundled', async () => {
            await expectMismatch(['0000_first'], 'newer', {})
        })

        it('refuses a gap in the applied history as diverged', async () => {
            await expectMismatch(['0001_second'], 'diverged')
        })

        it('refuses an unknown tag that sorts before the newest bundled one as diverged', async () => {
            await expectMismatch(['0000_first', '0000_unknown'], 'diverged')
        })

        it('refuses reordered ids as diverged', async () => {
            await expectMismatch(['0001_second', '0000_first'], 'diverged')
        })

        it('accepts an applied prefix of the bundled list', async () => {
            const { db, teardown: td } = createTestDatabase()
            teardown = td
            await seedTags(db, ['0000_first'])
            await db.run(sql`CREATE TABLE first_table (id TEXT PRIMARY KEY)`)

            await expect(runMigrations(db, BUNDLED)).resolves.toEqual({
                applied: 1,
                recovered: 0,
            })
        })
    })

    describe('recovery', () => {
        class FakeTimeoutError extends Error {}

        const SEEDED: MigrationConfig = {
            '0000_seed':
                "CREATE TABLE cache (id TEXT)\n--> statement-breakpoint\nINSERT INTO cache (id) VALUES ('a'), ('b')",
        }
        const SLOW: MigrationConfig = {
            ...SEEDED,
            '0001_slow': "UPDATE cache SET id = 'x/' || id",
        }

        // Fails the first `count` statements matching `pattern` once armed.
        const failing = (pattern: RegExp, count: number) => {
            let remaining = count
            let isArmed = false
            return {
                arm: () => {
                    isArmed = true
                },
                beforeExec: (statement: string) => {
                    if (isArmed && remaining > 0 && pattern.test(statement)) {
                        remaining--
                        throw new FakeTimeoutError('timed out')
                    }
                },
            }
        }

        const recoveryWith = (
            overrides: Partial<MigrationRecovery> = {},
        ): MigrationRecovery => ({
            isRecoverable: error =>
                error instanceof FakeTimeoutError ||
                (error instanceof Error &&
                    error.cause instanceof FakeTimeoutError),
            clear: async target => {
                await target.run(sql`DELETE FROM cache`)
            },
            onReset: vi.fn(),
            ...overrides,
        })

        const appliedTags = async (
            db: Parameters<typeof runMigrations>[0],
        ): Promise<string[]> =>
            (
                await db
                    .select({ tag: drizzleMigrationsTable.tag })
                    .from(drizzleMigrationsTable)
                    .all()
            ).map(row => row.tag)

        it('clears and reruns a migration that hit a recoverable failure', async () => {
            const fault = failing(/^UPDATE cache/, 1)
            const { db, teardown: td } = createTestDatabase(fault)
            teardown = td
            await runMigrations(db, SEEDED)
            fault.arm()
            const recovery = recoveryWith()

            const result = await runMigrations(db, SLOW, { recovery })

            expect(result).toEqual({ applied: 1, recovered: 1 })
            expect(await db.all(sql`SELECT * FROM cache`)).toHaveLength(0)
            expect(await appliedTags(db)).toContain('0001_slow')
            expect(recovery.onReset).toHaveBeenCalledExactlyOnceWith(
                '0001_slow',
            )
        })

        it('waits out a connection still busy with the timed-out statement', async () => {
            // The ROLLBACK and the first probes queue behind the slow statement
            // and time out as well.
            const fault = failing(/^(UPDATE cache|ROLLBACK|SELECT 1)/, 4)
            const { db, teardown: td } = createTestDatabase(fault)
            teardown = td
            await runMigrations(db, SEEDED)
            fault.arm()
            const recovery = recoveryWith()

            await runMigrations(db, SLOW, { recovery })

            expect(await appliedTags(db)).toContain('0001_slow')
            expect(recovery.onReset).toHaveBeenCalledOnce()
        })

        it('rethrows any other failure without clearing', async () => {
            const { db, teardown: td } = createTestDatabase()
            teardown = td
            const recovery = recoveryWith({ clear: vi.fn() })

            await expect(
                runMigrations(
                    db,
                    { '0000_broken': 'THIS IS NOT VALID SQL' },
                    { recovery },
                ),
            ).rejects.toThrow()

            expect(recovery.clear).not.toHaveBeenCalled()
            expect(recovery.onReset).not.toHaveBeenCalled()
        })

        it('keeps the migrated file when the reset hook throws', async () => {
            const fault = failing(/^UPDATE cache/, 1)
            const { db, teardown: td } = createTestDatabase(fault)
            teardown = td
            await runMigrations(db, SEEDED)
            fault.arm()
            const recovery = recoveryWith({
                onReset: vi.fn().mockRejectedValue(new Error('hook failed')),
            })

            const result = await runMigrations(db, SLOW, { recovery })

            expect(result).toEqual({ applied: 1, recovered: 1 })
            expect(await appliedTags(db)).toContain('0001_slow')
        })

        it('never clears for a transient failure, whatever the policy says', async () => {
            let isArmed = false
            const { db, teardown: td } = createTestDatabase({
                beforeExec: statement => {
                    if (isArmed && statement.startsWith('UPDATE cache')) {
                        throw new Error('database or disk is full')
                    }
                },
            })
            teardown = td
            await runMigrations(db, SEEDED)
            isArmed = true
            const recovery = recoveryWith({
                isRecoverable: () => true,
                clear: vi.fn(),
            })

            await expect(
                runMigrations(db, SLOW, { recovery }),
            ).rejects.toThrow()

            expect(recovery.clear).not.toHaveBeenCalled()
            expect(await db.all(sql`SELECT * FROM cache`)).toHaveLength(2)
        })

        it('fails when the rerun on the cleared tables fails too', async () => {
            const fault = failing(/^UPDATE cache/, 2)
            const { db, teardown: td } = createTestDatabase(fault)
            teardown = td
            await runMigrations(db, SEEDED)
            fault.arm()
            const recovery = recoveryWith()

            await expect(
                runMigrations(db, SLOW, { recovery }),
            ).rejects.toThrow()

            expect(await appliedTags(db)).not.toContain('0001_slow')
            expect(recovery.onReset).not.toHaveBeenCalled()
        })
    })
})
