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
import {
    logger,
    migrationId,
    reportMigrationOutcome,
    type MigrationCounts,
    type MigrationOutcomeResult,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { classifyDatabaseError, DatabaseSchemaMismatchError } from './errors'
import {
    runMigrations,
    type MigrationRecovery,
    type RunMigrationsOptions,
} from './migrator'
import { migrations } from './migrations'
import { endDatabaseSessions } from './session'
import {
    readSalvage,
    restoreSalvage,
    type SalvageCounts,
    type SalvagedTable,
} from './salvage'

export type { Database }

const DATABASE_NAME = 'pera.db'

let instance: Nullable<Database> = null

// A resync can't rebuild the submission ledger, its batches, the reviews that
// approved them or the tokens the user added by hand: losing the first three
// strands in-flight broadcasts the reconciler would otherwise settle, and
// batches part-way through their transactions. The phishing lists aren't user data and a resync
// can't rebuild them; emptied, every site would read as unlisted until the
// next refresh.
export const PHISHING_LIST_TABLES = [
    'phishing_list_domains',
    'phishing_list_addresses',
] as const

export const RESET_PRESERVED_TABLES = [
    'submission_attempts',
    'transaction_batches',
    'review_approvals',
    'account_added_tokens',
    ...PHISHING_LIST_TABLES,
] as const

// A locked database or a dead host costs seconds per statement, so the
// remaining tables only get this long, the first failing statement included.
const CARRY_ON_LIMIT_MS = 2000

// Only the user-state tables are carried across a rebuild. The phishing lists
// reseed from the bundled snapshot when empty, and copying them across the
// bridge would slow the rebuild.
const SALVAGED_TABLES = [
    'submission_attempts',
    'transaction_batches',
    'review_approvals',
    'account_added_tokens',
] as const

export type InitializeDatabaseOptions = {
    // Opt-in per platform. `isRecoverable` marks the failures a cache clear and
    // rerun can fix; on a host implementing both aside methods, a failure it
    // doesn't fix, an unreadable file and a schema this build can't migrate
    // rebuild the file instead.
    recovery?: Omit<MigrationRecovery, 'clear'>
    onUpgradeStart?: RunMigrationsOptions['onUpgradeStart']
}

type UpgradeSignal = { hasStarted: boolean; listeners: Array<() => void> }

type InitializationRun = { promise: Promise<void>; upgrade: UpgradeSignal }

// Android can remount the app root mid-upgrade; a second migrator's BEGIN would land inside the first's open transaction.
let activeInitialization: Nullable<InitializationRun> = null
// Bumped by reset and delete, so a run they orphaned can't install its handle or migrate under the next run.
let generation = 0

type RebuildableService = DatabaseService &
    Required<Pick<DatabaseService, 'moveAside' | 'restoreAside'>>

type DatabaseRecovery = NonNullable<InitializeDatabaseOptions['recovery']>

const canRebuild = (
    database: DatabaseService,
): database is RebuildableService =>
    typeof database.moveAside === 'function' &&
    typeof database.restoreAside === 'function'

const newestTag = (): Optional<string> => Object.keys(migrations).sort().at(-1)

const failureResult = (error: unknown): MigrationOutcomeResult => {
    if (error instanceof DatabaseSchemaMismatchError) {
        return {
            outcome: 'refused',
            reason:
                error.mismatch === 'newer' ? 'schema-newer' : 'schema-diverged',
        }
    }
    if (classifyDatabaseError(error) === 'unreadable') {
        return { outcome: 'deferred', reason: 'corrupt' }
    }
    return { outcome: 'failed', reason: 'threw' }
}

const reportDatabaseOutcome = (
    operation: 'run' | 'rebuild',
    result: MigrationOutcomeResult,
    counts?: Partial<MigrationCounts>,
): void => {
    const tag = newestTag()
    // oxlint-disable-next-line pera/migration-runners-report -- maintenance pass with nothing to do: no SQL migration ships
    if (tag === undefined) return
    reportMigrationOutcome({
        mechanism: 'sqlite',
        migrationId: migrationId(tag),
        operation,
        ...(counts === undefined ? {} : { counts }),
        ...result,
    })
}

// A failure while opening says nothing about the file's tables, so only an
// unreadable file justifies a rebuild there; anything else would move a file
// whose user-state rows were never read.
const shouldRebuild = (
    error: unknown,
    recovery: DatabaseRecovery,
    hasOpened: boolean,
): boolean => {
    const kind = classifyDatabaseError(error)
    return (
        error instanceof DatabaseSchemaMismatchError ||
        kind === 'unreadable' ||
        (hasOpened && kind !== 'transient' && recovery.isRecoverable(error))
    )
}

// The old file is only ever moved: salvage is read before the move, and a
// rebuild that can't produce a usable file moves it back.
const rebuildDatabase = async (
    database: RebuildableService,
    broken: Optional<Database>,
    recovery: DatabaseRecovery,
): Promise<Database> => {
    let salvaged: SalvagedTable[] = []
    try {
        if (broken) salvaged = await readSalvage(broken, SALVAGED_TABLES)
    } catch (error) {
        reportDatabaseOutcome('rebuild', { outcome: 'failed', reason: 'threw' })
        throw error
    }

    try {
        await database.moveAside(DATABASE_NAME)
    } catch (error) {
        reportDatabaseOutcome('rebuild', { outcome: 'failed', reason: 'threw' })
        throw error
    }

    let fresh: Database
    let counts: SalvageCounts
    try {
        fresh = await database.getDatabase(DATABASE_NAME)
        await runMigrations(fresh, migrations)
        counts = await restoreSalvage(fresh, salvaged)
    } catch (error) {
        logger.warn('[Database] rebuilt file failed to migrate', { error })
        try {
            await database.restoreAside(DATABASE_NAME)
        } catch (restoreError) {
            logger.warn('[Database] could not restore the kept file', {
                error: restoreError,
            })
        }
        reportDatabaseOutcome('rebuild', { outcome: 'failed', reason: 'threw' })
        throw error
    }

    try {
        await recovery.onReset(newestTag() ?? '')
    } catch (error) {
        logger.warn('[Database] reset hook failed after rebuild', { error })
    }
    reportDatabaseOutcome(
        'rebuild',
        { outcome: 'applied' },
        { seen: counts.read, changed: counts.restored, failed: counts.dropped },
    )
    return fresh
}

const runInitialization = async (
    database: DatabaseService,
    recovery: InitializeDatabaseOptions['recovery'],
    upgrade: UpgradeSignal,
): Promise<void> => {
    const startedIn = generation
    const isCurrent = () => startedIn === generation

    let db: Optional<Database>
    let handle: Optional<Database>
    try {
        db = await database.getDatabase(DATABASE_NAME)
        if (!isCurrent()) return

        const result = await runMigrations(db, migrations, {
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
        if (result.applied > 0) {
            reportDatabaseOutcome(
                'run',
                { outcome: 'applied' },
                { changed: result.applied, recovered: result.recovered },
            )
        }
        handle = db
    } catch (error) {
        logger.warn('[Database] migration run failed', { error })
        reportDatabaseOutcome('run', failureResult(error))
        const canRecover = recovery !== undefined && canRebuild(database)
        // A host that can't rebuild keeps running on a newer schema, as it did
        // before the check existed: refusing would leave a rolled-back build
        // unable to start. Nothing is migrated, since the history isn't ours.
        if (
            !canRecover &&
            db !== undefined &&
            error instanceof DatabaseSchemaMismatchError &&
            error.mismatch === 'newer'
        ) {
            handle = db
        } else if (
            !canRecover ||
            !isCurrent() ||
            !shouldRebuild(error, recovery, db !== undefined)
        ) {
            throw error
        } else {
            try {
                handle = await rebuildDatabase(database, db, recovery)
            } catch {
                // rebuildDatabase has reported and logged why; the run failed
                // for the original error.
                throw error
            }
        }
    }

    if (handle !== undefined && isCurrent()) instance = handle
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

/**
 * Deletes the copies of the database a rebuild kept for diagnosis. A wipe
 * calls it because those copies hold the wallet it is removing.
 */
export const discardKeptDatabase = async (
    databaseService: DatabaseService,
): Promise<void> => {
    await databaseService.discardAside?.(DATABASE_NAME)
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
 *
 * A table that fails doesn't keep the later ones full; the first failure is
 * rethrown once they have been tried.
 */
export const clearDatabase = async (
    db: Database = getDatabase(),
    {
        keep = [],
        canContinue = () => true,
    }: { keep?: readonly string[]; canContinue?: () => boolean } = {},
): Promise<void> => {
    await endDatabaseSessions()
    const tables = await db.values<[string]>(sql`
        SELECT name FROM sqlite_master
        WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%'
          AND name != '__drizzle_migrations'
    `)

    // Unwrapped, because `classifyDatabaseError` reads its `cause` chain.
    let failure: Optional<{ error: unknown; startedAt: number }>
    for (const [name] of tables) {
        if (keep.includes(name)) continue
        if (failure && Date.now() - failure.startedAt >= CARRY_ON_LIMIT_MS)
            break
        if (!canContinue()) break
        const startedAt = Date.now()
        try {
            await db.run(sql.raw(`DELETE FROM "${name}"`))
        } catch (error) {
            failure ??= { error, startedAt }
        }
    }
    if (failure) throw failure.error
}
