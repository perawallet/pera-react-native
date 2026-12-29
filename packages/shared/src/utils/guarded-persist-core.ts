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

import type { StateCreator, StoreMutatorIdentifier } from 'zustand'
import {
    // oxlint-disable-next-line no-restricted-imports -- the one sanctioned wrapper
    persist,
    type PersistOptions,
    type PersistStorage,
    type StorageValue,
} from 'zustand/middleware'
import { AppError, ErrorCategory } from '../errors/base'
import type {
    MigrationCounts,
    MigrationOutcomeResult,
} from '../migration/outcome-reporter'
import type { ReadResult } from '../migration/read-result'
import type { Nullable, Optional } from './types'

/** The synchronous key-value surface every platform's `keyValueStorage` exposes. */
export type QuarantinableStorage = {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
}

export type QuarantineReason =
    | 'unreadable'
    | 'missing-migrate'
    | 'migrate-failed'
    | 'merge-failed'
    | 'newer-version'

export type QuarantinedState = {
    reason: QuarantineReason
    /** The version stamped on the stored blob, when it could be parsed. */
    storedVersion: Optional<number>
    codeVersion: number
    /** Epoch milliseconds. */
    quarantinedAt: number
    /** The stored value byte-for-byte, so a later build can re-run a fixed migrate over it. */
    raw: string
}

/** Why the core is dropping the store's writes for the rest of a hydration. */
export type WritesBlockedReason =
    | 'unreadable'
    | 'quarantine-failed'
    | 'snapshot-failed'

export type GuardedPersistOptions<S, U = S> = Omit<
    PersistOptions<S, U>,
    'storage'
> & {
    storage: () => QuarantinableStorage
    // Untyped on purpose: the blob is only trusted after migrate, and a typed
    // value here would make TS infer the persisted shape from the serializer.
    serialize?: (value: StorageValue<unknown>) => string
    deserialize?: (raw: string) => StorageValue<unknown>
    /**
     * The stored state is refetched or rebuilt on demand, so a reset loses
     * nothing. `pera/store-migration-fixtures` asks a cache for no fixtures and
     * no `migrate`. Runtime behaviour is unchanged: a bumped cache without a
     * `migrate` still quarantines its old blob.
     */
    isCache?: boolean
    /** Called each time the core blocks writes. A throw is swallowed. */
    onWritesBlocked?: (reason: WritesBlockedReason) => void
    /** Counts for the run event. A throw drops the counts, never the migration. */
    migrationCounts?: (
        persistedState: unknown,
        migrated: U,
        fromVersion: number,
    ) => Partial<MigrationCounts>
}

/** Reports how a store's `migrate` ended; the app wires it to `reportMigrationOutcome`. */
export type PersistedStoreRunReporter = (
    storeName: string,
    codeVersion: number,
    result: MigrationOutcomeResult,
    counts?: Partial<MigrationCounts>,
) => void

/** Where quarantines are reported; the logger in the app, a no-op in test mocks. */
export type QuarantineReporter = {
    critical(error: Error, context: Record<string, unknown>): void
    warn(message: string, context: Record<string, unknown>): void
}

/**
 * The snapshot kit as the core sees it. Injected so this file stays free of
 * the logger the kit's reporter pulls in: the mobile test mock imports it.
 * `take` throws when the copy is not on disk.
 */
export type PersistedStoreSnapshots = {
    take: (
        storage: QuarantinableStorage,
        storeName: string,
        codeVersion: number,
    ) => void
    noteLaunch: (storage: QuarantinableStorage, storeName: string) => void
    releaseIfDue: (
        storage: QuarantinableStorage,
        storeName: string,
        codeVersion: number,
        checks: { isMigrationDone: () => boolean; isHealthy: () => boolean },
    ) => void
    discard: (storage: QuarantinableStorage, storeName: string) => void
}

export class PersistedStateQuarantinedError extends AppError {
    constructor(storeName: string, reason: QuarantineReason) {
        super(
            `Persisted store "${storeName}" could not be restored (${reason}); its stored state was quarantined`,
            { category: ErrorCategory.STORAGE },
        )
        this.name = 'PersistedStateQuarantinedError'
    }
}

export const quarantineKeyFor = (storeName: string): string =>
    `${storeName}::quarantine`

const parseEntries = (value: string): Nullable<QuarantinedState[]> => {
    try {
        const parsed: unknown = JSON.parse(value)
        return Array.isArray(parsed) ? (parsed as QuarantinedState[]) : null
    } catch {
        // allow-swallow: a damaged quarantine list reads as null, and `writeQuarantine` keeps its bytes as an entry
        return null
    }
}

export const readQuarantinedStates = (
    storage: QuarantinableStorage,
    storeName: string,
): QuarantinedState[] => {
    const value = storage.getItem(quarantineKeyFor(storeName))
    return value === null ? [] : (parseEntries(value) ?? [])
}

/**
 * Reads the quarantined states without ever writing. A `failed` result says
 * nothing about whether entries exist, so callers must not treat it as empty.
 */
export const readQuarantine = (
    storage: QuarantinableStorage,
    storeName: string,
): ReadResult<QuarantinedState[]> => {
    let value: Nullable<string>
    try {
        value = storage.getItem(quarantineKeyFor(storeName))
    } catch {
        return { status: 'failed', reason: 'unavailable' }
    }
    if (value === null) return { status: 'absent' }
    const entries = parseEntries(value)
    return entries === null
        ? { status: 'failed', reason: 'corrupt' }
        : { status: 'read', value: entries }
}

// Stores whose latest hydration blocked writes.
const writeBlockedStores = new Set<string>()

/**
 * Whether the store's state can be taken for what was last saved. A quarantined
 * or write-blocked store still reports `hasHydrated()`, on defaults, so nothing
 * may be deleted on what it says. So does one whose blob the storage lists but
 * won't hand out, as a storage that verifies its records does with one it
 * rejects.
 */
export const isPersistedStoreIntact = (
    storage: QuarantinableStorage & { getAllKeys(): string[] },
    storeName: string,
): boolean => {
    if (writeBlockedStores.has(storeName)) return false
    if (readQuarantine(storage, storeName).status !== 'absent') return false
    try {
        return (
            storage.getItem(storeName) !== null ||
            !storage.getAllKeys().includes(storeName)
        )
    } catch {
        // allow-swallow: a store that can't be checked can't be vouched for
        return false
    }
}

const writeQuarantine = (
    storage: QuarantinableStorage,
    storeName: string,
    entry: QuarantinedState,
): void => {
    const key = quarantineKeyFor(storeName)
    const existing = storage.getItem(key)
    let entries: QuarantinedState[] = []
    if (existing !== null) {
        // A damaged quarantine record is itself kept as an entry, never dropped.
        entries = parseEntries(existing) ?? [
            {
                ...entry,
                reason: 'unreadable',
                storedVersion: undefined,
                raw: existing,
            },
        ]
    }
    // A blob that fails the same way every launch is copied once, not per launch.
    if (entries.some(e => e.raw === entry.raw)) return
    storage.setItem(key, JSON.stringify([...entries, entry]))
}

const defaultMerge = <S>(persisted: unknown, current: S): S => ({
    ...current,
    ...(persisted as Partial<S>),
})

const guardOptions = <S, U>(
    reporter: QuarantineReporter,
    snapshots: Optional<PersistedStoreSnapshots>,
    reportRun: Optional<PersistedStoreRunReporter>,
    {
        storage: getStorage,
        serialize = JSON.stringify,
        deserialize = raw => JSON.parse(raw) as StorageValue<unknown>,
        migrate,
        merge = defaultMerge,
        onRehydrateStorage,
        isCache: _isCache,
        onWritesBlocked,
        migrationCounts,
        ...options
    }: GuardedPersistOptions<S, U>,
): PersistOptions<S, U> => {
    // Resolved once at store creation, as createJSONStorage did: a factory that
    // throws leaves the store unpersisted rather than failing to load.
    let kv: QuarantinableStorage
    try {
        kv = getStorage()
    } catch {
        // allow-swallow: a factory that throws leaves the store unpersisted, by design
        // An explicit undefined: omitting the key lets persist default to localStorage.
        return {
            ...options,
            storage: undefined,
            migrate,
            merge,
            onRehydrateStorage,
        }
    }
    const codeVersion = options.version ?? 0
    let lastRaw: Nullable<string> = null
    let lastStoredVersion: Optional<number>
    // Set when the stored blob can't be read or copied aside: it is then the
    // sole copy, so writes are dropped rather than overwrite it. Each
    // hydration decides again, so a retry that reads the blob unblocks.
    let writesBlocked = false

    const blockWrites = (reason: WritesBlockedReason): void => {
        writesBlocked = true
        writeBlockedStores.add(options.name)
        try {
            onWritesBlocked?.(reason)
        } catch {
            // allow-swallow: the observer must not fail hydration
        }
    }

    const reportMigration = (
        result: MigrationOutcomeResult,
        counts?: Partial<MigrationCounts>,
    ): void => {
        try {
            if (counts === undefined) {
                reportRun?.(options.name, codeVersion, result)
            } else {
                reportRun?.(options.name, codeVersion, result, counts)
            }
        } catch {
            // allow-swallow: reporting never throws into a migration
        }
    }

    // The migrated state only counts as applied once it is on disk: a failed
    // write-back leaves the old version stamped, so the next launch migrates
    // again and must not have been reported as done.
    let pendingApplied: Optional<{ counts: Optional<Partial<MigrationCounts>> }>

    const settleApplied = (isWritten: boolean): void => {
        if (!pendingApplied) return
        const { counts } = pendingApplied
        pendingApplied = undefined
        if (isWritten) {
            reportMigration({ outcome: 'applied' }, counts)
        } else {
            reportMigration({ outcome: 'failed', reason: 'write-failed' })
        }
    }

    const countMigration = (
        persistedState: unknown,
        migrated: U,
        version: number,
    ): Optional<Partial<MigrationCounts>> => {
        try {
            return migrationCounts?.(persistedState, migrated, version)
        } catch {
            // allow-swallow: counts are telemetry, so a throwing counter reports none
            return undefined
        }
    }
    // What is on disk, not what was read: the release check must not re-read
    // the store's own key, which `gateWritesOnHydration` takes for a new
    // hydration and drops the store's writes until the next merge.
    let versionOnDisk: Optional<number>
    let quarantinedThisLaunch = false

    const preserve = (reason: QuarantineReason, cause?: unknown): void => {
        if (lastRaw === null) return
        quarantinedThisLaunch = true
        try {
            writeQuarantine(kv, options.name, {
                reason,
                storedVersion: lastStoredVersion,
                codeVersion,
                quarantinedAt: Date.now(),
                raw: lastRaw,
            })
        } catch (error) {
            // allow-swallow: writes are blocked and the failure is reported critical below
            blockWrites('quarantine-failed')
            reporter.critical(
                new PersistedStateQuarantinedError(options.name, reason),
                { cause, quarantineError: error, writesBlocked },
            )
            return
        }
        const context = {
            cause,
            storedVersion: lastStoredVersion,
            codeVersion,
        }
        // Opening an older build over newer data is a tester's downgrade, not a bug.
        if (reason === 'newer-version') {
            reporter.warn(
                new PersistedStateQuarantinedError(options.name, reason)
                    .message,
                context,
            )
        } else {
            reporter.critical(
                new PersistedStateQuarantinedError(options.name, reason),
                context,
            )
        }
    }

    const storage: PersistStorage<U> = {
        getItem: name => {
            lastRaw = null
            lastStoredVersion = undefined
            versionOnDisk = undefined
            writesBlocked = false
            writeBlockedStores.delete(name)
            settleApplied(false)
            let raw: Nullable<string>
            try {
                raw = kv.getItem(name)
            } catch (error) {
                // allow-swallow: writes are blocked and the failure is reported critical below
                blockWrites('unreadable')
                reporter.critical(
                    new PersistedStateQuarantinedError(name, 'unreadable'),
                    { cause: error, writesBlocked },
                )
                return null
            }
            if (raw === null) return null
            lastRaw = raw
            try {
                const value = deserialize(raw)
                lastStoredVersion = value.version
                versionOnDisk = value.version
                // Unvalidated until migrate/merge, which take it as unknown anyway.
                return value as StorageValue<U>
            } catch (error) {
                // allow-swallow: `preserve` quarantines the unreadable blob
                preserve('unreadable', error)
                return null
            }
        },
        setItem: (name, value) => {
            if (writesBlocked) {
                settleApplied(false)
                return
            }
            try {
                kv.setItem(name, serialize(value))
            } catch (error) {
                settleApplied(false)
                throw error
            }
            versionOnDisk = value.version
            settleApplied(true)
        },
        removeItem: name => {
            kv.removeItem(name)
            kv.removeItem(quarantineKeyFor(name))
            snapshots?.discard(kv, name)
        },
    }

    // zustand persist only calls migrate on a version mismatch, and on a throw
    // it keeps the initial state, which the next set() then writes over the
    // stored blob. Returning undefined instead lands on the same defaults, but
    // only after the blob has been copied aside.
    const guardedMigrate = (
        persistedState: unknown,
        version: number,
    ): U | Promise<U> => {
        if (version > codeVersion) preserve('newer-version')
        const isRun = version < codeVersion
        if (!migrate) {
            if (isRun) {
                preserve('missing-migrate')
                // 'threw' is the closest reason: no migration path exists.
                reportMigration({ outcome: 'failed', reason: 'threw' })
            }
            return undefined as U
        }
        if (snapshots && isRun) {
            // No copy, no migration: the blob on disk is untouched, so there
            // is nothing to quarantine, and the store runs on defaults.
            try {
                snapshots.take(kv, options.name, codeVersion)
            } catch {
                blockWrites('snapshot-failed')
                reportMigration({ outcome: 'deferred', reason: 'write-failed' })
                return undefined as U
            }
        }
        const onFailure = (error: unknown): U => {
            preserve('migrate-failed', error)
            if (isRun) reportMigration({ outcome: 'failed', reason: 'threw' })
            return undefined as U
        }
        const onMigrated = (migrated: U): U => {
            if (isRun) {
                pendingApplied = {
                    counts: countMigration(persistedState, migrated, version),
                }
            }
            return migrated
        }
        try {
            const result = migrate(persistedState, version)
            return result instanceof Promise
                ? result.then(onMigrated, onFailure)
                : onMigrated(result)
        } catch (error) {
            // allow-swallow: `onFailure` handles it
            return onFailure(error)
        }
    }

    const guardedMerge = (persistedState: unknown, currentState: S): S => {
        try {
            return merge(persistedState, currentState)
        } catch (error) {
            // allow-swallow: `preserve` quarantines the state before the defaults are used
            preserve('merge-failed', error)
            return currentState
        }
    }

    let hasCountedLaunch = false
    let hasCheckedRelease = false
    const guardedOnRehydrateStorage: PersistOptions<
        S,
        U
    >['onRehydrateStorage'] = state => {
        const callback = onRehydrateStorage?.(state)
        return (hydrated, error) => {
            if (snapshots && error === undefined) {
                try {
                    if (!hasCountedLaunch) {
                        hasCountedLaunch = true
                        snapshots.noteLaunch(kv, options.name)
                    }
                    // A hydration that read no blob (web storage still locked)
                    // can't say whether the migration is done, so the check
                    // waits for one that did.
                    if (!hasCheckedRelease && versionOnDisk !== undefined) {
                        hasCheckedRelease = true
                        snapshots.releaseIfDue(kv, options.name, codeVersion, {
                            isMigrationDone: () =>
                                versionOnDisk === codeVersion,
                            isHealthy: () =>
                                !quarantinedThisLaunch && !writesBlocked,
                        })
                    }
                } catch {
                    // allow-swallow: retention bookkeeping must not fail hydration
                }
            }
            return callback?.(hydrated, error)
        }
    }

    return {
        ...options,
        storage,
        migrate: guardedMigrate,
        merge: guardedMerge,
        onRehydrateStorage: guardedOnRehydrateStorage,
    }
}

type GuardedPersist = <
    T,
    Mps extends [StoreMutatorIdentifier, unknown][] = [],
    Mcs extends [StoreMutatorIdentifier, unknown][] = [],
    U = T,
>(
    initializer: StateCreator<T, [...Mps, ['zustand/persist', unknown]], Mcs>,
    options: GuardedPersistOptions<T, U>,
    // The persisted shape is erased to `unknown`, as createJSONStorage left it,
    // so stores keep typing themselves `WithPersist<StoreApi<S>, unknown>`.
) => StateCreator<T, Mps, [['zustand/persist', unknown], ...Mcs]>

/**
 * zustand's `persist`, except that state it cannot restore is never lost. When
 * the stored blob won't parse, has no migrate path, or its migrate or merge
 * throws, the raw blob is appended to the `<name>::quarantine` key and
 * reported before the store falls back to its defaults; a blob from a newer
 * build is copied the same way before an older build rewrites it.
 * `clearStorage()` removes the quarantined copies with the store.
 *
 * With `snapshots`, the stored blob is also copied to `<name>::snapshot` before
 * any `migrate` runs, and a store that cannot be copied is not migrated. With
 * `reportRun`, each run of `migrate` reports one outcome.
 *
 * Writes are dropped while the stored blob is neither readable nor copied
 * aside, until a later hydration reads it. `onWritesBlocked` lets the store
 * refuse what would otherwise look saved.
 */
export const createGuardedPersist =
    (
        reporter: QuarantineReporter,
        snapshots?: PersistedStoreSnapshots,
        reportRun?: PersistedStoreRunReporter,
    ): GuardedPersist =>
    <
        T,
        Mps extends [StoreMutatorIdentifier, unknown][] = [],
        Mcs extends [StoreMutatorIdentifier, unknown][] = [],
        U = T,
    >(
        initializer: StateCreator<
            T,
            [...Mps, ['zustand/persist', unknown]],
            Mcs
        >,
        options: GuardedPersistOptions<T, U>,
    ) =>
        persist(
            initializer,
            guardOptions(reporter, snapshots, reportRun, options),
        ) as StateCreator<T, Mps, [['zustand/persist', unknown], ...Mcs]>
