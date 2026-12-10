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
import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core'
import type { Database } from '@perawallet/wallet-extension-platform'
import { logger } from '@perawallet/wallet-core-shared'
import { classifyDatabaseError, DatabaseSchemaMismatchError } from './errors'

export type MigrationConfig = Record<string, string>

const drizzleMigrations = sqliteTable('__drizzle_migrations', {
    id: integer('id').primaryKey({ autoIncrement: true }),
    tag: text('tag').notNull().unique(),
    createdAt: integer('created_at').notNull(),
})

// Each attempt is bounded by the caller's own statement timeout, so this caps
// how long recovery waits for a statement that outlived its deadline.
const DRAIN_ATTEMPTS = 10

/**
 * Turns a migration the platform can never finish into a wipe and a rerun.
 * Any migration may hit this, so it wraps every one rather than being opted
 * into per migration.
 */
export type MigrationRecovery = {
    /**
     * True for a failure a cache clear and rerun fixes, such as a
     * per-statement timeout. Never asked about a transient error, and the
     * runner also asks it whether a rebuild is worth trying.
     */
    isRecoverable: (error: unknown) => boolean
    /** Empties the cache tables; the migration then reruns on what is left. */
    clear: (db: Database) => Promise<void>
    /**
     * Runs after the rerun commits, so its caller can resync and notify. Also
     * runs after a rebuild, with the newest bundled tag.
     */
    onReset: (tag: string) => Promise<void> | void
}

export type RunMigrationsOptions = {
    recovery?: MigrationRecovery
    /**
     * Called once, before the first pending migration, when the database
     * already holds data from an earlier version. Never on a fresh install,
     * where every migration runs against empty tables.
     */
    onUpgradeStart?: () => void
}

const applyMigration = async (
    db: Database,
    tag: string,
    migrationSql: string,
): Promise<void> => {
    const statements = migrationSql
        .split('--> statement-breakpoint')
        .map(s => s.trim())
        .filter(s => s.length > 0)

    // One transaction per migration, covering the tag insert too: an
    // interrupted or failed run must leave no half-applied schema, or the
    // retry on next boot hits errors like "duplicate column" forever.
    await db.run(sql.raw('BEGIN'))
    try {
        for (const statement of statements) {
            await db.run(sql.raw(statement))
        }
        await db
            .insert(drizzleMigrations)
            .values({ tag, createdAt: Date.now() })
            .run()
        await db.run(sql.raw('COMMIT'))
    } catch (error) {
        try {
            await db.run(sql.raw('ROLLBACK'))
        } catch {
            // The connection may already be unusable; the original
            // error below is the one that matters.
        }
        throw error
    }
}

// A full disk or a locked file would fail the rerun too, so no host policy
// can opt a transient error into a clear.
const canClear = (error: unknown, recovery?: MigrationRecovery): boolean =>
    recovery !== undefined &&
    classifyDatabaseError(error) !== 'transient' &&
    recovery.isRecoverable(error)

// A timed-out statement keeps running behind the timeout, and the ROLLBACK
// above queues behind it and may time out too. Once a trivial query answers,
// both have run; the second ROLLBACK covers one that never reached the
// connection.
const drainConnection = async (
    db: Database,
    recovery: MigrationRecovery,
): Promise<void> => {
    for (let attempt = 1; ; attempt++) {
        try {
            await db.run(sql.raw('SELECT 1'))
            break
        } catch (error) {
            if (!canClear(error, recovery) || attempt >= DRAIN_ATTEMPTS) {
                throw error
            }
        }
    }
    try {
        await db.run(sql.raw('ROLLBACK'))
    } catch {
        // "no transaction is active": the first ROLLBACK already ran.
    }
}

export type MigrationRunResult = {
    /** Migrations applied by this run, including those that needed a recovery. */
    applied: number
    /** Those among them that applied only after `recovery.clear`. */
    recovered: number
}

// Applied tags must be the first n bundled tags in order: a database written
// by a newer build, or one whose history differs, can't be migrated forward.
const assertAppliedPrefix = (
    appliedTags: readonly string[],
    bundledTags: readonly string[],
): void => {
    let matching = 0
    while (
        matching < appliedTags.length &&
        matching < bundledTags.length &&
        appliedTags[matching] === bundledTags[matching]
    ) {
        matching++
    }
    const tail = appliedTags.slice(matching)
    if (tail.length === 0) return

    const bundled = new Set(bundledTags)
    const newest = bundledTags.at(-1)
    const isNewer = tail.every(
        tag => !bundled.has(tag) && (newest === undefined || tag > newest),
    )
    throw new DatabaseSchemaMismatchError(isNewer ? 'newer' : 'diverged')
}

export const runMigrations = async (
    db: Database,
    migrations: MigrationConfig,
    { recovery, onUpgradeStart }: RunMigrationsOptions = {},
): Promise<MigrationRunResult> => {
    await db.run(sql`
        CREATE TABLE IF NOT EXISTS __drizzle_migrations (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            tag TEXT NOT NULL UNIQUE,
            created_at INTEGER NOT NULL
        )
    `)

    const appliedRows = await db
        .select({ tag: drizzleMigrations.tag })
        .from(drizzleMigrations)
        .orderBy(drizzleMigrations.id)
        .all()
    const appliedTags = appliedRows.map(row => row.tag)

    const bundledTags = Object.keys(migrations).sort()
    assertAppliedPrefix(appliedTags, bundledTags)

    const pending = bundledTags.slice(appliedTags.length)
    if (appliedTags.length > 0 && pending.length > 0) onUpgradeStart?.()

    let recovered = 0
    for (const tag of pending) {
        try {
            await applyMigration(db, tag, migrations[tag])
        } catch (error) {
            if (!recovery || !canClear(error, recovery)) {
                throw error
            }
            await drainConnection(db, recovery)
            await recovery.clear(db)
            await applyMigration(db, tag, migrations[tag])
            recovered++
            try {
                await recovery.onReset(tag)
            } catch (resetError) {
                // The file is migrated; a failing hook must not read as a
                // failed migration and get the file rebuilt.
                logger.warn('[Database] reset hook failed', {
                    error: resetError,
                })
            }
        }
    }
    return { applied: pending.length, recovered }
}
