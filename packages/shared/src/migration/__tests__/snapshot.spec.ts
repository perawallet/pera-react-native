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
import type { QuarantinableStorage } from '../../utils/guarded-persist-core'
import { migrationId, setMigrationOutcomeSink } from '../outcome-reporter'
import {
    SNAPSHOT_MIN_AGE_MS,
    SNAPSHOT_MIN_LAUNCHES,
    SnapshotWriteError,
    discardSnapshot,
    displacedKeyFor,
    noteSnapshotLaunch,
    persistedStoreSnapshots,
    readSnapshot,
    releaseSnapshotIfDue,
    resetSnapshotLaunchNotes,
    restoreSnapshot,
    snapshotKeyFor,
    snapshotLaunchesKeyFor,
    snapshotMigratedAtKeyFor,
    takeSnapshot,
    type MigrationSubject,
} from '../snapshot'

type MemoryStorage = QuarantinableStorage & { data: Map<string, string> }

const memoryStorage = (initial: Record<string, string> = {}): MemoryStorage => {
    const data = new Map<string, string>(Object.entries(initial))
    return {
        data,
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => {
            data.set(key, value)
        },
        removeItem: key => {
            data.delete(key)
        },
    }
}

const SNAPSHOT_KEY = snapshotKeyFor('items-store')
const DISPLACED_KEY = displacedKeyFor(SNAPSHOT_KEY)
const LAUNCHES_KEY = snapshotLaunchesKeyFor(SNAPSHOT_KEY)
const MIGRATED_AT_KEY = snapshotMigratedAtKeyFor(SNAPSHOT_KEY)
const NOW = 1_800_000_000_000
const DAY_MS = 86_400_000

const subject: MigrationSubject = {
    mechanism: 'persisted-store',
    migrationId: migrationId('items-store/v2'),
}

const seedSnapshot = (
    notes: MemoryStorage,
    entries: Record<string, string>,
    takenAt = NOW,
    launches?: number,
): void => {
    notes.setItem(SNAPSHOT_KEY, JSON.stringify({ takenAt, entries }))
    if (launches !== undefined) notes.setItem(LAUNCHES_KEY, String(launches))
}

const take = (
    notes: QuarantinableStorage,
    source: QuarantinableStorage,
    keys = ['a', 'b'],
    now = NOW,
) =>
    takeSnapshot({
        subject,
        notes,
        snapshotKey: SNAPSHOT_KEY,
        source,
        keys,
        now,
    })

const restore = (notes: QuarantinableStorage, target: QuarantinableStorage) =>
    restoreSnapshot({
        subject,
        notes,
        snapshotKey: SNAPSHOT_KEY,
        target,
        now: NOW,
    })

describe('snapshot', () => {
    const sink = vi.fn()

    beforeEach(() => {
        setMigrationOutcomeSink(sink)
        sink.mockClear()
        resetSnapshotLaunchNotes()
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
    })

    describe('takeSnapshot', () => {
        it('copies each listed key byte-for-byte, skips absent keys and stamps takenAt', () => {
            const source = memoryStorage({ a: '{"x":1}', c: 'unlisted' })
            const notes = memoryStorage()

            const result = take(notes, source, ['a', 'b'])

            expect(result).toBe('taken')
            expect(JSON.parse(notes.getItem(SNAPSHOT_KEY)!)).toEqual({
                takenAt: NOW,
                entries: { a: '{"x":1}' },
            })
        })

        it('reports the copy as applied with the entry count and nothing else', () => {
            const source = memoryStorage({ a: '1', b: '2' })

            take(memoryStorage(), source)

            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'snapshot',
                outcome: 'applied',
                counts: { changed: 2 },
            })
        })

        it('keeps the held snapshot byte-identical and reports it skipped', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original' }, NOW - DAY_MS)
            const held = notes.getItem(SNAPSHOT_KEY)

            const result = take(notes, memoryStorage({ a: 'newer' }))

            expect(result).toBe('exists')
            expect(notes.getItem(SNAPSHOT_KEY)).toBe(held)
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'snapshot',
                outcome: 'skipped',
                reason: 'snapshot-exists',
            })
        })

        it('restarts the retention window when a later migration runs under it, leaving the copy as it was', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original' }, NOW - 40 * DAY_MS, 9)
            const held = notes.getItem(SNAPSHOT_KEY)

            take(notes, memoryStorage({ a: 'newer' }))

            expect(notes.getItem(SNAPSHOT_KEY)).toBe(held)
            expect(notes.getItem(LAUNCHES_KEY)).toBeNull()
            expect(notes.getItem(MIGRATED_AT_KEY)).toBe(String(NOW))
            expect(
                releaseSnapshotIfDue({
                    subject,
                    notes,
                    snapshotKey: SNAPSHOT_KEY,
                    now: NOW + DAY_MS,
                    isMigrationDone: () => true,
                    isHealthy: () => true,
                }),
            ).toBe(false)
        })

        it('throws, so the migration does not run, when the window cannot be restarted', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original' })
            notes.setItem = () => {}

            expect(() => take(notes, memoryStorage({ a: 'newer' }))).toThrow(
                SnapshotWriteError,
            )
            expect(sink).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    operation: 'snapshot',
                    outcome: 'deferred',
                    reason: 'write-failed',
                }),
            )
        })

        it('writes and reports nothing when the source holds none of the keys', () => {
            const notes = memoryStorage()

            const result = take(notes, memoryStorage())

            expect(result).toBe('empty')
            expect(notes.data.size).toBe(0)
            expect(sink).not.toHaveBeenCalled()
        })

        it('replaces a corrupt snapshot, which could restore nothing, and resets its launch count', () => {
            const notes = memoryStorage({
                [SNAPSHOT_KEY]: '{not json',
                [LAUNCHES_KEY]: '9',
            })

            const result = take(notes, memoryStorage({ a: '1' }))

            expect(result).toBe('taken')
            expect(readSnapshot(notes, SNAPSHOT_KEY)).toEqual({
                status: 'read',
                value: { takenAt: NOW, launches: 0, entries: { a: '1' } },
            })
        })

        it('throws and reports write-failed when the write throws', () => {
            const notes = memoryStorage()
            notes.setItem = () => {
                throw new Error('disk full')
            }

            expect(() => take(notes, memoryStorage({ a: '1' }))).toThrow(
                SnapshotWriteError,
            )
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'snapshot',
                outcome: 'deferred',
                reason: 'write-failed',
            })
        })

        it('throws when the storage drops the write, which only the read-back catches', () => {
            const notes = memoryStorage()
            notes.setItem = () => {}

            expect(() => take(notes, memoryStorage({ a: '1' }))).toThrow(
                SnapshotWriteError,
            )
            expect(sink).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    outcome: 'deferred',
                    reason: 'write-failed',
                }),
            )
        })

        it('throws and reports the reason when an existing snapshot cannot be read', () => {
            const notes = memoryStorage()
            notes.getItem = () => {
                throw new Error('locked')
            }

            expect(() => take(notes, memoryStorage({ a: '1' }))).toThrow(
                SnapshotWriteError,
            )
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'snapshot',
                outcome: 'deferred',
                reason: 'unavailable',
            })
        })

        it('throws when the source cannot be read, rather than copying a partial set', () => {
            const source = memoryStorage({ a: '1' })
            source.getItem = () => {
                throw new Error('locked')
            }

            expect(() => take(memoryStorage(), source)).toThrow(
                SnapshotWriteError,
            )
        })
    })

    describe('readSnapshot', () => {
        it('reads absent when nothing is stored', () => {
            expect(readSnapshot(memoryStorage(), SNAPSHOT_KEY)).toEqual({
                status: 'absent',
            })
        })

        it('reads the entries with the launch count from its own key', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' }, 5, 3)

            expect(readSnapshot(notes, SNAPSHOT_KEY)).toEqual({
                status: 'read',
                value: { takenAt: 5, launches: 3, entries: { a: '1' } },
            })
        })

        it('reads an unparseable launch count as 0', () => {
            const notes = memoryStorage({ [LAUNCHES_KEY]: 'many' })
            seedSnapshot(notes, { a: '1' })

            expect(readSnapshot(notes, SNAPSHOT_KEY)).toMatchObject({
                value: { launches: 0 },
            })
        })

        it.each([
            ['bad JSON', '{nope'],
            ['an array', '[]'],
            ['a missing takenAt', '{"entries":{}}'],
            ['a non-finite takenAt', '{"takenAt":"soon","entries":{}}'],
            ['missing entries', '{"takenAt":1}'],
            ['array entries', '{"takenAt":1,"entries":[]}'],
            ['a non-string entry', '{"takenAt":1,"entries":{"a":1}}'],
        ])('reads %s as corrupt', (_name, raw) => {
            const notes = memoryStorage({ [SNAPSHOT_KEY]: raw })

            expect(readSnapshot(notes, SNAPSHOT_KEY)).toEqual({
                status: 'failed',
                reason: 'corrupt',
            })
        })

        it('reads unavailable when the storage throws', () => {
            const notes = memoryStorage()
            notes.getItem = () => {
                throw new Error('locked')
            }

            expect(readSnapshot(notes, SNAPSHOT_KEY)).toEqual({
                status: 'failed',
                reason: 'unavailable',
            })
        })
    })

    describe('restoreSnapshot', () => {
        it('puts the original bytes back, keeps unrelated keys, and saves what it overwrote', () => {
            const notes = memoryStorage()
            const target = memoryStorage({ a: 'original-a', b: 'original-b' })
            take(notes, target)
            target.setItem('a', 'migrated-a')
            target.setItem('b', 'rewritten-b')
            target.setItem('c', 'new-key')
            sink.mockClear()

            const result = restore(notes, target)

            expect(result).toEqual({ status: 'read', value: 2 })
            expect(target.getItem('a')).toBe('original-a')
            expect(target.getItem('b')).toBe('original-b')
            expect(target.getItem('c')).toBe('new-key')
            expect(JSON.parse(notes.getItem(DISPLACED_KEY)!).entries).toEqual({
                a: 'migrated-a',
                b: 'rewritten-b',
            })
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'restore',
                outcome: 'applied',
                counts: { changed: 2 },
            })
        })

        it('writes a key the migration removed, and never removes one', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original-a' })
            const target = memoryStorage({ extra: 'x' })

            restore(notes, target)

            expect(target.getItem('a')).toBe('original-a')
            expect(target.getItem('extra')).toBe('x')
        })

        it('keeps the first displaced value per key when run twice', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original' })
            const target = memoryStorage({ a: 'first-migrated' })

            restore(notes, target)
            target.setItem('a', 'second-migrated')
            restore(notes, target)

            expect(JSON.parse(notes.getItem(DISPLACED_KEY)!).entries).toEqual({
                a: 'first-migrated',
            })
            expect(target.getItem('a')).toBe('original')
        })

        it('leaves the target unchanged when the displaced copy cannot be written', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original' })
            const target = memoryStorage({ a: 'migrated' })
            const write = notes.setItem
            notes.setItem = (key, value) => {
                if (key === DISPLACED_KEY) throw new Error('disk full')
                write(key, value)
            }

            const result = restore(notes, target)

            expect(result).toEqual({ status: 'failed', reason: 'unavailable' })
            expect(target.getItem('a')).toBe('migrated')
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'restore',
                outcome: 'deferred',
                reason: 'write-failed',
            })
        })

        it('reports failed when a target write throws midway', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1', b: '2' })
            const target = memoryStorage()
            const write = target.setItem
            target.setItem = (key, value) => {
                if (key === 'b') throw new Error('disk full')
                write(key, value)
            }

            const result = restore(notes, target)

            expect(result).toEqual({ status: 'failed', reason: 'unavailable' })
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'restore',
                outcome: 'failed',
                reason: 'write-failed',
            })
        })

        it('reports skipped and returns absent when there is no snapshot', () => {
            const result = restore(memoryStorage(), memoryStorage())

            expect(result).toEqual({ status: 'absent' })
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'restore',
                outcome: 'skipped',
                reason: 'nothing-to-do',
            })
        })

        it('defers with the read failure when the snapshot or the displaced copy is unreadable', () => {
            const corruptSnapshot = memoryStorage({ [SNAPSHOT_KEY]: '{nope' })
            expect(restore(corruptSnapshot, memoryStorage())).toEqual({
                status: 'failed',
                reason: 'corrupt',
            })

            const corruptDisplaced = memoryStorage({ [DISPLACED_KEY]: '{nope' })
            seedSnapshot(corruptDisplaced, { a: '1' })
            const target = memoryStorage({ a: 'migrated' })
            expect(restore(corruptDisplaced, target)).toEqual({
                status: 'failed',
                reason: 'corrupt',
            })
            expect(target.getItem('a')).toBe('migrated')
        })

        it('writes nothing and defers when the target holds a value canDisplace refuses', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: 'original-a', b: 'original-b' })
            const target = memoryStorage({
                a: 'migrated-a',
                b: 'plaintext-secret',
            })

            const result = restoreSnapshot({
                subject,
                notes,
                snapshotKey: SNAPSHOT_KEY,
                target,
                now: NOW,
                canDisplace: (_key, value) => value !== 'plaintext-secret',
            })

            expect(result).toEqual({ status: 'failed', reason: 'unknown' })
            expect(target.getItem('a')).toBe('migrated-a')
            expect(target.getItem('b')).toBe('plaintext-secret')
            expect(notes.getItem(DISPLACED_KEY)).toBeNull()
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'restore',
                outcome: 'deferred',
                reason: 'unknown',
            })
        })

        it('returns a killed migration to the pre-migration bytes', () => {
            const target = memoryStorage({ a: 'old-a', b: 'old-b' })
            const notes = memoryStorage()
            const migrate = () => {
                take(notes, target)
                target.setItem('a', 'new-a')
                throw new Error('killed before b')
            }

            expect(migrate).toThrow('killed before b')
            expect(notes.getItem(SNAPSHOT_KEY)).not.toBeNull()
            restore(notes, target)

            expect(target.getItem('a')).toBe('old-a')
            expect(target.getItem('b')).toBe('old-b')
        })
    })

    describe('noteSnapshotLaunch', () => {
        it('counts one launch per process per snapshot key', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' })

            noteSnapshotLaunch(notes, SNAPSHOT_KEY)
            noteSnapshotLaunch(notes, SNAPSHOT_KEY)

            expect(notes.getItem(LAUNCHES_KEY)).toBe('1')
        })

        it('counts again in a new process', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' })

            noteSnapshotLaunch(notes, SNAPSHOT_KEY)
            resetSnapshotLaunchNotes()
            noteSnapshotLaunch(notes, SNAPSHOT_KEY)

            expect(notes.getItem(LAUNCHES_KEY)).toBe('2')
        })

        it('does nothing without a snapshot', () => {
            const notes = memoryStorage()

            noteSnapshotLaunch(notes, SNAPSHOT_KEY)

            expect(notes.data.size).toBe(0)
        })

        it('never throws', () => {
            const notes = memoryStorage()
            notes.getItem = () => {
                throw new Error('locked')
            }

            expect(() => noteSnapshotLaunch(notes, SNAPSHOT_KEY)).not.toThrow()
        })
    })

    describe('releaseSnapshotIfDue', () => {
        const dueAt = NOW + SNAPSHOT_MIN_AGE_MS
        const release = (
            notes: QuarantinableStorage,
            overrides: Partial<{
                now: number
                isMigrationDone: () => boolean
                isHealthy: () => boolean
            }> = {},
        ) =>
            releaseSnapshotIfDue({
                subject,
                notes,
                snapshotKey: SNAPSHOT_KEY,
                now: dueAt,
                isMigrationDone: () => true,
                isHealthy: () => true,
                ...overrides,
            })

        it('discards all three keys and reports released once old enough, launched enough, done and healthy', () => {
            const notes = memoryStorage({ [DISPLACED_KEY]: '{}' })
            seedSnapshot(notes, { a: '1' }, NOW, SNAPSHOT_MIN_LAUNCHES)

            const released = release(notes)

            expect(released).toBe(true)
            expect(notes.data.size).toBe(0)
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'release',
                outcome: 'applied',
            })
        })

        it.each([
            ['too young', { now: dueAt - 1 }, SNAPSHOT_MIN_LAUNCHES],
            ['launched too few times', {}, SNAPSHOT_MIN_LAUNCHES - 1],
            ['behind the clock', { now: NOW - DAY_MS }, SNAPSHOT_MIN_LAUNCHES],
        ])(
            'keeps it when %s, without asking the checks or reporting',
            (_name, overrides, launches) => {
                const notes = memoryStorage()
                seedSnapshot(notes, { a: '1' }, NOW, launches)
                const isMigrationDone = vi.fn(() => true)
                const isHealthy = vi.fn(() => true)

                const released = release(notes, {
                    ...overrides,
                    isMigrationDone,
                    isHealthy,
                })

                expect(released).toBe(false)
                expect(notes.getItem(SNAPSHOT_KEY)).not.toBeNull()
                expect(isMigrationDone).not.toHaveBeenCalled()
                expect(isHealthy).not.toHaveBeenCalled()
                expect(sink).not.toHaveBeenCalled()
            },
        )

        it('keeps it while the migration is not done', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' }, NOW, SNAPSHOT_MIN_LAUNCHES)

            expect(release(notes, { isMigrationDone: () => false })).toBe(false)
            expect(notes.getItem(SNAPSHOT_KEY)).not.toBeNull()
        })

        it('keeps it when the launch is unhealthy', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' }, NOW, SNAPSHOT_MIN_LAUNCHES)

            expect(release(notes, { isHealthy: () => false })).toBe(false)
            expect(notes.getItem(SNAPSHOT_KEY)).not.toBeNull()
        })

        it('does nothing without a snapshot', () => {
            expect(release(memoryStorage())).toBe(false)
            expect(sink).not.toHaveBeenCalled()
        })

        it('defers with the read failure when the snapshot cannot be read', () => {
            const notes = memoryStorage()
            notes.getItem = () => {
                throw new Error('locked')
            }

            expect(release(notes)).toBe(false)
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'release',
                outcome: 'deferred',
                reason: 'unavailable',
            })
        })

        it('discards a corrupt snapshot, which restores nothing, once launched enough', () => {
            const notes = memoryStorage({
                [SNAPSHOT_KEY]: '{nope',
                [LAUNCHES_KEY]: String(SNAPSHOT_MIN_LAUNCHES),
            })

            expect(release(notes)).toBe(true)
            expect(notes.data.size).toBe(0)
        })

        it('keeps a corrupt snapshot launched too few times, or while unhealthy', () => {
            const young = memoryStorage({
                [SNAPSHOT_KEY]: '{nope',
                [LAUNCHES_KEY]: String(SNAPSHOT_MIN_LAUNCHES - 1),
            })
            const sick = memoryStorage({
                [SNAPSHOT_KEY]: '{nope',
                [LAUNCHES_KEY]: String(SNAPSHOT_MIN_LAUNCHES),
            })

            expect(release(young)).toBe(false)
            expect(release(sick, { isHealthy: () => false })).toBe(false)
            expect(young.getItem(SNAPSHOT_KEY)).not.toBeNull()
            expect(sick.getItem(SNAPSHOT_KEY)).not.toBeNull()
        })

        it('counts the window from the latest migration that ran under the copy', () => {
            const notes = memoryStorage({
                [MIGRATED_AT_KEY]: String(dueAt - DAY_MS),
            })
            seedSnapshot(notes, { a: '1' }, NOW, SNAPSHOT_MIN_LAUNCHES)

            expect(release(notes)).toBe(false)
            expect(
                release(notes, { now: dueAt - DAY_MS + SNAPSHOT_MIN_AGE_MS }),
            ).toBe(true)
        })

        it('reports failed and keeps the snapshot when a removal throws', () => {
            const notes = memoryStorage()
            seedSnapshot(notes, { a: '1' }, NOW, SNAPSHOT_MIN_LAUNCHES)
            notes.removeItem = () => {
                throw new Error('locked')
            }

            expect(release(notes)).toBe(false)
            expect(notes.getItem(SNAPSHOT_KEY)).not.toBeNull()
            expect(sink).toHaveBeenCalledExactlyOnceWith({
                mechanism: 'persisted-store',
                migrationId: 'items-store/v2',
                operation: 'release',
                outcome: 'failed',
                reason: 'write-failed',
            })
        })
    })

    describe('discardSnapshot', () => {
        it('removes the snapshot, the displaced copy and its retention marks', () => {
            const notes = memoryStorage({
                [DISPLACED_KEY]: '{}',
                [MIGRATED_AT_KEY]: '5',
                other: 'kept',
            })
            seedSnapshot(notes, { a: '1' }, NOW, 2)

            discardSnapshot(notes, SNAPSHOT_KEY)

            expect([...notes.data.keys()]).toEqual(['other'])
        })
    })

    describe('persistedStoreSnapshots', () => {
        it('snapshots the store key under <name>::snapshot with a <name>/v<version> id', () => {
            const storage = memoryStorage({ 'items-store': '{"version":1}' })

            persistedStoreSnapshots.take(storage, 'items-store', 2)

            expect(JSON.parse(storage.getItem(SNAPSHOT_KEY)!).entries).toEqual({
                'items-store': '{"version":1}',
            })
            expect(sink).toHaveBeenCalledExactlyOnceWith(
                expect.objectContaining({
                    mechanism: 'persisted-store',
                    migrationId: 'items-store/v2',
                    operation: 'snapshot',
                }),
            )
        })

        it('throws when the store name cannot form a migration id', () => {
            const storage = memoryStorage({ 'bad name': '{}' })

            expect(() =>
                persistedStoreSnapshots.take(storage, 'bad name', 2),
            ).toThrow()
            expect(storage.getItem('bad name::snapshot')).toBeNull()
        })
    })
})
