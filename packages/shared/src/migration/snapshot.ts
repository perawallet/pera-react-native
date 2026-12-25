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

import { AppError, ErrorCategory } from '../errors/base'
import type {
    PersistedStoreSnapshots,
    QuarantinableStorage,
} from '../utils/guarded-persist-core'
import type { Nullable, Optional } from '../utils/types'
import {
    migrationId,
    reportMigrationOutcome,
    type MigrationCounts,
    type MigrationId,
    type MigrationMechanism,
    type MigrationOperation,
    type MigrationOutcomeResult,
} from './outcome-reporter'
import {
    readAbsent,
    readFailed,
    readValue,
    type ReadResult,
} from './read-result'

export type MigrationSubject = {
    readonly mechanism: MigrationMechanism
    readonly migrationId: MigrationId
}

export type MigrationSnapshot = {
    /** Epoch milliseconds. */
    readonly takenAt: number
    /** Launches counted since the copy was taken; read from its own key. */
    readonly launches: number
    /** Each key's value exactly as it was stored. */
    readonly entries: Readonly<Record<string, string>>
}

/** `empty`: the source held none of the listed keys, so nothing was written. */
export type TakeSnapshotResult = 'taken' | 'exists' | 'empty'

export type TakeSnapshotRequest = {
    subject: MigrationSubject
    notes: QuarantinableStorage
    snapshotKey: string
    source: QuarantinableStorage
    keys: readonly string[]
    now: number
}

export type RestoreSnapshotRequest = {
    subject: MigrationSubject
    notes: QuarantinableStorage
    snapshotKey: string
    target: QuarantinableStorage
    now: number
    /**
     * Asked before the target's current value is saved aside. When it says no
     * for any key, the restore writes nothing: the displaced copy must not
     * hold a value the snapshot itself would refuse to copy.
     */
    canDisplace?: (key: string, value: string) => boolean
}

export type ReleaseSnapshotRequest = {
    subject: MigrationSubject
    notes: QuarantinableStorage
    snapshotKey: string
    now: number
    /** Called only once age and launches have passed. */
    isMigrationDone: () => boolean
    isHealthy: () => boolean
}

/** 30 days. */
export const SNAPSHOT_MIN_AGE_MS = 2_592_000_000
export const SNAPSHOT_MIN_LAUNCHES = 5

export const snapshotKeyFor = (storeName: string): string =>
    `${storeName}::snapshot`

export const displacedKeyFor = (snapshotKey: string): string =>
    `${snapshotKey}::displaced`

export const snapshotLaunchesKeyFor = (snapshotKey: string): string =>
    `${snapshotKey}::launches`

export const snapshotMigratedAtKeyFor = (snapshotKey: string): string =>
    `${snapshotKey}::migratedAt`

export class SnapshotWriteError extends AppError {
    constructor() {
        super('A migration snapshot could not be written', {
            category: ErrorCategory.STORAGE,
        })
        this.name = 'SnapshotWriteError'
    }
}

type SnapshotBlob = {
    takenAt: number
    entries: Record<string, string>
}

const emit = (
    subject: MigrationSubject,
    operation: MigrationOperation,
    result: MigrationOutcomeResult,
    counts?: Partial<MigrationCounts>,
): void => {
    reportMigrationOutcome({
        mechanism: subject.mechanism,
        migrationId: subject.migrationId,
        operation,
        ...(counts === undefined ? {} : { counts }),
        ...result,
    })
}

const parseBlob = (raw: string): Optional<SnapshotBlob> => {
    try {
        const parsed: unknown = JSON.parse(raw)
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return undefined
        }
        const { takenAt, entries } = parsed as Record<string, unknown>
        if (typeof takenAt !== 'number' || !Number.isFinite(takenAt)) {
            return undefined
        }
        if (
            typeof entries !== 'object' ||
            entries === null ||
            Array.isArray(entries)
        ) {
            return undefined
        }
        if (Object.values(entries).some(value => typeof value !== 'string')) {
            return undefined
        }
        return { takenAt, entries: entries as Record<string, string> }
    } catch {
        return undefined
    }
}

const readBlob = (
    notes: QuarantinableStorage,
    key: string,
): ReadResult<SnapshotBlob> => {
    let raw: Nullable<string>
    try {
        raw = notes.getItem(key)
    } catch {
        return readFailed('unavailable')
    }
    if (raw === null) return readAbsent()
    const blob = parseBlob(raw)
    return blob === undefined ? readFailed('corrupt') : readValue(blob)
}

// An unreadable or garbled counter reads as 0, which can only delay a release.
const readLaunches = (
    notes: QuarantinableStorage,
    snapshotKey: string,
): number => {
    try {
        const raw = notes.getItem(snapshotLaunchesKeyFor(snapshotKey))
        if (raw === null || !/^\d+$/.test(raw)) return 0
        const count = Number(raw)
        return Number.isSafeInteger(count) ? count : 0
    } catch {
        return 0
    }
}

// Epoch ms when a later migration restarted the retention window, if one did.
const readMigratedAt = (
    notes: QuarantinableStorage,
    snapshotKey: string,
): Optional<number> => {
    try {
        const raw = notes.getItem(snapshotMigratedAtKeyFor(snapshotKey))
        if (raw === null || !/^\d+$/.test(raw)) return undefined
        const at = Number(raw)
        return Number.isSafeInteger(at) ? at : undefined
    } catch {
        return undefined
    }
}

export const readSnapshot = (
    notes: QuarantinableStorage,
    snapshotKey: string,
): ReadResult<MigrationSnapshot> => {
    const blob = readBlob(notes, snapshotKey)
    if (blob.status !== 'read') return blob
    return readValue({
        ...blob.value,
        launches: readLaunches(notes, snapshotKey),
    })
}

// A write MMKV or a quota dropped reads back as a different value.
const writeAndVerify = (
    notes: QuarantinableStorage,
    key: string,
    value: string,
): boolean => {
    notes.setItem(key, value)
    return notes.getItem(key) === value
}

const restartRetention = (
    notes: QuarantinableStorage,
    snapshotKey: string,
    now: number,
): boolean => {
    try {
        notes.removeItem(snapshotLaunchesKeyFor(snapshotKey))
        return writeAndVerify(
            notes,
            snapshotMigratedAtKeyFor(snapshotKey),
            String(now),
        )
    } catch {
        return false
    }
}

/**
 * Copies `keys` from `source` into `notes` before a migration's first write.
 * The first copy wins until released, so a restore returns to the earliest
 * bytes. Throws `SnapshotWriteError` when the copy is not on disk, and the
 * caller must then not migrate.
 */
export const takeSnapshot = (
    request: TakeSnapshotRequest,
): TakeSnapshotResult => {
    const { subject, notes, snapshotKey, source, keys, now } = request

    const existing = readBlob(notes, snapshotKey)
    if (existing.status === 'read') {
        // Another migration is about to write under this copy, so the copy
        // must outlive it too: the old window may already be due.
        if (!restartRetention(notes, snapshotKey, now)) {
            emit(subject, 'snapshot', {
                outcome: 'deferred',
                reason: 'write-failed',
            })
            throw new SnapshotWriteError()
        }
        emit(subject, 'snapshot', {
            outcome: 'skipped',
            reason: 'snapshot-exists',
        })
        return 'exists'
    }
    // A corrupt copy restores nothing, so it is replaced rather than kept.
    if (existing.status === 'failed' && existing.reason !== 'corrupt') {
        emit(subject, 'snapshot', {
            outcome: 'deferred',
            reason: existing.reason,
        })
        throw new SnapshotWriteError()
    }

    const entries: Record<string, string> = {}
    try {
        for (const key of keys) {
            const value = source.getItem(key)
            if (value !== null) entries[key] = value
        }
    } catch {
        emit(subject, 'snapshot', {
            outcome: 'deferred',
            reason: 'unavailable',
        })
        throw new SnapshotWriteError()
    }
    const count = Object.keys(entries).length
    // A fresh install has nothing to copy, and an empty copy would block a real one.
    if (count === 0) return 'empty'

    let written = false
    try {
        // Marks left by an earlier copy must not shorten this one's retention.
        notes.removeItem(snapshotLaunchesKeyFor(snapshotKey))
        notes.removeItem(snapshotMigratedAtKeyFor(snapshotKey))
        written = writeAndVerify(
            notes,
            snapshotKey,
            JSON.stringify({ takenAt: now, entries } satisfies SnapshotBlob),
        )
    } catch {
        written = false
    }
    if (!written) {
        emit(subject, 'snapshot', {
            outcome: 'deferred',
            reason: 'write-failed',
        })
        throw new SnapshotWriteError()
    }
    emit(subject, 'snapshot', { outcome: 'applied' }, { changed: count })
    return 'taken'
}

/**
 * Puts the snapshot's bytes back into `target`. Never removes a key, and first
 * saves what it overwrites under the displaced key, where an earlier entry
 * wins so it holds the earliest bytes any restore replaced. The snapshot stays
 * until released.
 */
export const restoreSnapshot = (
    request: RestoreSnapshotRequest,
): ReadResult<number> => {
    const { subject, notes, snapshotKey, target, now, canDisplace } = request
    const displacedKey = displacedKeyFor(snapshotKey)

    const snapshot = readBlob(notes, snapshotKey)
    if (snapshot.status === 'absent') {
        emit(subject, 'restore', {
            outcome: 'skipped',
            reason: 'nothing-to-do',
        })
        return readAbsent()
    }
    if (snapshot.status === 'failed') {
        emit(subject, 'restore', {
            outcome: 'deferred',
            reason: snapshot.reason,
        })
        return snapshot
    }
    const displaced = readBlob(notes, displacedKey)
    if (displaced.status === 'failed') {
        emit(subject, 'restore', {
            outcome: 'deferred',
            reason: displaced.reason,
        })
        return displaced
    }

    const { entries } = snapshot.value
    const overwritten: Record<string, string> = {}
    let refused = false
    try {
        for (const [key, original] of Object.entries(entries)) {
            const current = target.getItem(key)
            if (current !== null && current !== original) {
                if (canDisplace && !canDisplace(key, current)) refused = true
                overwritten[key] = current
            }
        }
    } catch {
        emit(subject, 'restore', {
            outcome: 'deferred',
            reason: 'unavailable',
        })
        return readFailed('unavailable')
    }
    if (refused) {
        // Overwriting would destroy a value that cannot be saved safely.
        emit(subject, 'restore', { outcome: 'deferred', reason: 'unknown' })
        return readFailed('unknown')
    }

    if (Object.keys(overwritten).length > 0) {
        const earlier = displaced.status === 'read' ? displaced.value : null
        const merged: SnapshotBlob = {
            takenAt: earlier?.takenAt ?? now,
            entries: { ...overwritten, ...earlier?.entries },
        }
        let saved = false
        try {
            saved = writeAndVerify(notes, displacedKey, JSON.stringify(merged))
        } catch {
            saved = false
        }
        if (!saved) {
            emit(subject, 'restore', {
                outcome: 'deferred',
                reason: 'write-failed',
            })
            return readFailed('unavailable')
        }
    }

    try {
        for (const [key, original] of Object.entries(entries)) {
            target.setItem(key, original)
        }
    } catch {
        emit(subject, 'restore', { outcome: 'failed', reason: 'write-failed' })
        return readFailed('unavailable')
    }
    const restored = Object.keys(entries).length
    emit(subject, 'restore', { outcome: 'applied' }, { changed: restored })
    return readValue(restored)
}

const notedLaunches = new Set<string>()

/** Tests only: each simulated process starts with no launch counted. */
export const resetSnapshotLaunchNotes = (): void => notedLaunches.clear()

/**
 * Counts this process as one launch of the snapshot, at most once per key.
 * Never throws: bookkeeping must not break hydration.
 */
export const noteSnapshotLaunch = (
    notes: QuarantinableStorage,
    snapshotKey: string,
): void => {
    if (notedLaunches.has(snapshotKey)) return
    notedLaunches.add(snapshotKey)
    try {
        if (notes.getItem(snapshotKey) === null) return
        const launches = readLaunches(notes, snapshotKey)
        notes.setItem(snapshotLaunchesKeyFor(snapshotKey), String(launches + 1))
    } catch {
        // A missed count only delays the release.
    }
}

/**
 * Removes the snapshot, its displaced copy and its launch counter. Throws on a
 * storage error; the snapshot goes last so a retry still finds it.
 */
export const discardSnapshot = (
    notes: QuarantinableStorage,
    snapshotKey: string,
): void => {
    notes.removeItem(snapshotLaunchesKeyFor(snapshotKey))
    notes.removeItem(snapshotMigratedAtKeyFor(snapshotKey))
    notes.removeItem(displacedKeyFor(snapshotKey))
    notes.removeItem(snapshotKey)
}

/**
 * Takes entries their owner discarded out of the snapshot and its displaced
 * copy; a copy left with none, or one that no longer parses, goes whole.
 * `selectKeys` gets every copy's entries. Throws, with the copy as it was, when
 * one can't be read or rewritten.
 */
export const forgetSnapshotEntries = (
    notes: QuarantinableStorage,
    snapshotKey: string,
    selectKeys: (
        copies: readonly MigrationSnapshot['entries'][],
    ) => ReadonlySet<string>,
): void => {
    const copies = [displacedKeyFor(snapshotKey), snapshotKey].flatMap(key => {
        const blob = readBlob(notes, key)
        if (blob.status === 'read') return [{ key, ...blob.value }]
        if (blob.status === 'failed') {
            if (blob.reason !== 'corrupt') throw new SnapshotWriteError()
            notes.removeItem(key)
        }
        return []
    })
    if (copies.length === 0) return
    const forgotten = selectKeys(copies.map(({ entries }) => entries))
    for (const { key, takenAt, entries } of copies) {
        const all = Object.entries(entries)
        const kept = all.filter(([name]) => !forgotten.has(name))
        if (kept.length === all.length) continue
        if (kept.length > 0) {
            const blob: SnapshotBlob = {
                takenAt,
                entries: Object.fromEntries(kept),
            }
            if (!writeAndVerify(notes, key, JSON.stringify(blob))) {
                throw new SnapshotWriteError()
            }
        } else if (key === snapshotKey) {
            discardSnapshot(notes, snapshotKey)
        } else {
            notes.removeItem(key)
        }
    }
}

/**
 * Discards the snapshot once its retention window has passed (age and
 * launches, counted from the latest migration that ran under it) and the
 * migration is done and the launch healthy. A clock set behind the window's
 * start is never due. A copy that no longer parses restores nothing, so it
 * is discarded on launches alone.
 */
export const releaseSnapshotIfDue = (
    request: ReleaseSnapshotRequest,
): boolean => {
    const { subject, notes, snapshotKey, now } = request

    const snapshot = readBlob(notes, snapshotKey)
    if (snapshot.status === 'absent') return false
    if (snapshot.status === 'failed' && snapshot.reason !== 'corrupt') {
        emit(subject, 'release', {
            outcome: 'deferred',
            reason: snapshot.reason,
        })
        return false
    }
    const starts = [readMigratedAt(notes, snapshotKey)]
    if (snapshot.status === 'read') starts.push(snapshot.value.takenAt)
    const windowStart = Math.max(
        ...starts.filter((at): at is number => at !== undefined),
    )
    if (
        Number.isFinite(windowStart) &&
        now - windowStart < SNAPSHOT_MIN_AGE_MS
    ) {
        return false
    }
    if (readLaunches(notes, snapshotKey) < SNAPSHOT_MIN_LAUNCHES) return false
    if (!request.isMigrationDone() || !request.isHealthy()) return false

    try {
        discardSnapshot(notes, snapshotKey)
    } catch {
        emit(subject, 'release', { outcome: 'failed', reason: 'write-failed' })
        return false
    }
    emit(subject, 'release', { outcome: 'applied' })
    return true
}

export const persistedStoreSubject = (
    storeName: string,
    codeVersion: number,
): MigrationSubject => ({
    mechanism: 'persisted-store',
    migrationId: migrationId(`${storeName}/v${codeVersion}`),
})

/** What `guardedPersist` injects into the core, bound to the store's own storage. */
export const persistedStoreSnapshots: PersistedStoreSnapshots = {
    take: (storage, storeName, codeVersion) => {
        takeSnapshot({
            subject: persistedStoreSubject(storeName, codeVersion),
            notes: storage,
            snapshotKey: snapshotKeyFor(storeName),
            source: storage,
            keys: [storeName],
            now: Date.now(),
        })
    },
    noteLaunch: (storage, storeName) => {
        noteSnapshotLaunch(storage, snapshotKeyFor(storeName))
    },
    releaseIfDue: (storage, storeName, codeVersion, checks) => {
        releaseSnapshotIfDue({
            subject: persistedStoreSubject(storeName, codeVersion),
            notes: storage,
            snapshotKey: snapshotKeyFor(storeName),
            now: Date.now(),
            ...checks,
        })
    },
    discard: (storage, storeName) => {
        discardSnapshot(storage, snapshotKeyFor(storeName))
    },
}
