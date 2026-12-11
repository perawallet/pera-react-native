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
import type {
    Database,
    DatabaseService,
} from '@perawallet/wallet-extension-platform'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    runMigrations,
    type MigrationRecovery,
    type RunMigrationsOptions,
} from './migrator'
import { migrations } from './migrations'

export type { Database }

const DATABASE_NAME = 'pera.db'

let instance: Nullable<Database> = null

// The submission ledger, its batches and the reviews that approved them are
// the only tables not rebuilt by a resync: losing them strands in-flight
// broadcasts the reconciler would otherwise settle, and batches part-way
// through their transactions. The phishing lists aren't user data and a resync
// can't rebuild them; emptied, every site would read as unlisted until the
// next refresh.
export const RESET_PRESERVED_TABLES = [
    'submission_attempts',
    'transaction_batches',
    'review_approvals',
    'phishing_list_domains',
    'phishing_list_addresses',
] as const

export type InitializeDatabaseOptions = {
    // Opt-in per platform: only a host with a per-statement timeout can fail a
    // migration that a retry never outlasts.
    recovery?: Omit<MigrationRecovery, 'clear'>
    onUpgradeStart?: RunMigrationsOptions['onUpgradeStart']
}

type UpgradeSignal = { hasStarted: boolean; listeners: Array<() => void> }

type InitializationRun = { promise: Promise<void>; upgrade: UpgradeSignal }

// Android can remount the app root mid-upgrade; a second migrator's BEGIN would land inside the first's open transaction.
let activeInitialization: Nullable<InitializationRun> = null
// Bumped by reset and delete, so a run they orphaned can't install its handle or migrate under the next run.
let generation = 0

const runInitialization = async (
    database: DatabaseService,
    recovery: InitializeDatabaseOptions['recovery'],
    upgrade: UpgradeSignal,
): Promise<void> => {
    const startedIn = generation
    const db = await database.getDatabase(DATABASE_NAME)
    if (startedIn !== generation) return

    instance = db
    await runMigrations(db, migrations, {
        onUpgradeStart: () => {
            upgrade.hasStarted = true
            for (const listener of upgrade.listeners) listener()
        },
        recovery: recovery && {
            ...recovery,
            clear: target =>
                clearDatabase(target, { keep: RESET_PRESERVED_TABLES }),
        },
    })
}

/**
 * A call made while an earlier one is still running joins it: it settles with
 * that run, its `onUpgradeStart` fires when (or at once if) that run's upgrade
 * started, and its `database` and `recovery` are ignored. `resetDatabase` and
 * `deleteDatabase` drop the shared run, so the next call starts a fresh one;
 * `clearDatabase` keeps the connection and leaves it alone.
 */
export const initializeDatabase = (
    database: DatabaseService,
    { recovery, onUpgradeStart }: InitializeDatabaseOptions = {},
): Promise<void> => {
    if (activeInitialization) {
        const { promise, upgrade } = activeInitialization
        if (onUpgradeStart) {
            if (upgrade.hasStarted) onUpgradeStart()
            else upgrade.listeners.push(onUpgradeStart)
        }
        return promise
    }

    const upgrade: UpgradeSignal = { hasStarted: false, listeners: [] }
    if (onUpgradeStart) upgrade.listeners.push(onUpgradeStart)

    const run: InitializationRun = {
        promise: runInitialization(database, recovery, upgrade),
        upgrade,
    }
    activeInitialization = run
    const clear = () => {
        if (activeInitialization === run) activeInitialization = null
    }
    run.promise.then(clear, clear)

    return run.promise
}

export const getDatabase = (): Database => {
    if (instance === null) {
        throw new Error(
            'Database not initialized. Call initializeDatabase() during app bootstrap.',
        )
    }

    return instance
}

export const resetDatabase = (): void => {
    generation += 1
    instance = null
    activeInitialization = null
}

export const deleteDatabase = async (
    databaseService: DatabaseService,
): Promise<void> => {
    // Cleared before the await, so a call made while the file is deleted
    // starts its own run instead of joining the one this orphans.
    generation += 1
    instance = null
    activeInitialization = null
    await databaseService.delete(DATABASE_NAME)
}

/**
 * Wipe all user data by emptying every table on the live connection, rather
 * than closing + deleting + reopening the database file. Tearing the native
 * connection down (deleteDatabase) while other callers — notably the sync
 * service, which reads/writes via getDatabase() outside React Query — still
 * have statements in flight frees the sqlite3 handle out from under them,
 * crashing libexpo-sqlite.so with a SIGSEGV. expo-sqlite serializes operations
 * on a single connection, so emptying tables here queues safely behind any
 * in-flight work and never invalidates a handle.
 *
 * The schema and __drizzle_migrations bookkeeping are preserved, so the
 * connection stays valid and migrations are not re-run.
 */
export const clearDatabase = async (
    db: Database = getDatabase(),
    { keep = [] }: { keep?: readonly string[] } = {},
): Promise<void> => {
    const tables = await db.values<[string]>(sql`
        SELECT name FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
          AND name != '__drizzle_migrations'
    `)

    for (const [name] of tables) {
        if (keep.includes(name)) continue
        await db.run(sql.raw(`DELETE FROM "${name}"`))
    }
}
