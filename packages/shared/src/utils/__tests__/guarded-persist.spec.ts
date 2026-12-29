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

import { describe, it, expect, beforeEach, vi } from 'vitest'
import { create } from 'zustand'
import {
    guardedPersist,
    isPersistedStoreIntact,
    quarantineKeyFor,
    readQuarantine,
    readQuarantinedStates,
    type GuardedPersistOptions,
    type QuarantinableStorage,
} from '../guarded-persist'
import { createGuardedPersist } from '../guarded-persist-core'
import { logger } from '../logging'
import { migrationId } from '../../migration/outcome-reporter'
import {
    displacedKeyFor,
    resetSnapshotLaunchNotes,
    restoreSnapshot,
    snapshotKeyFor,
    snapshotLaunchesKeyFor,
} from '../../migration/snapshot'
import type { Nullable } from '../types'

// The snapshot kit's reporter logs each outcome at info.
vi.mock('../logging', () => ({
    logger: { critical: vi.fn(), warn: vi.fn(), info: vi.fn() },
}))

const NAME = 'items-store'

type ItemsState = {
    items: string[]
    add: (item: string) => void
}

const createMemoryStorage = (): QuarantinableStorage & {
    data: Map<string, string>
    getAllKeys: () => string[]
} => {
    const data = new Map<string, string>()
    return {
        data,
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => {
            data.set(key, value)
        },
        removeItem: key => {
            data.delete(key)
        },
        getAllKeys: () => [...data.keys()],
    }
}

const createItemsStore = (
    storage: QuarantinableStorage,
    options: Partial<GuardedPersistOptions<ItemsState, { items: string[] }>>,
) =>
    create<ItemsState>()(
        guardedPersist(
            set => ({
                items: [],
                add: item => set(state => ({ items: [...state.items, item] })),
            }),
            {
                name: NAME,
                storage: () => storage,
                version: 2,
                partialize: state => ({ items: state.items }),
                ...options,
            },
        ),
    )

const stored = (state: unknown, version: number): string =>
    JSON.stringify({ state, version })

describe('guardedPersist', () => {
    let storage: ReturnType<typeof createMemoryStorage>

    beforeEach(() => {
        vi.clearAllMocks()
        storage = createMemoryStorage()
    })

    it('hydrates and migrates like persist when nothing fails', () => {
        storage.setItem(NAME, stored({ list: ['a'] }, 1))

        const store = createItemsStore(storage, {
            migrate: state => ({ items: (state as { list: string[] }).list }),
        })

        expect(store.getState().items).toEqual(['a'])
        expect(JSON.parse(storage.getItem(NAME)!)).toEqual({
            state: { items: ['a'] },
            version: 2,
        })
        expect(readQuarantinedStates(storage, NAME)).toEqual([])
        expect(logger.critical).not.toHaveBeenCalled()
    })

    it('persists an isCache store as any other and keeps the flag out of persist', () => {
        const store = createItemsStore(storage, { isCache: true })

        store.getState().add('a')

        expect(JSON.parse(storage.getItem(NAME)!)).toEqual({
            state: { items: ['a'] },
            version: 2,
        })
        expect(store.persist.getOptions()).not.toHaveProperty('isCache')
    })

    it('quarantines the raw blob when migrate throws, so a later write cannot erase it', () => {
        const raw = stored({ list: ['a', 'b'] }, 1)
        storage.setItem(NAME, raw)

        const store = createItemsStore(storage, {
            migrate: () => {
                throw new Error('bad shape')
            },
        })
        store.getState().add('fresh')

        expect(store.getState().items).toEqual(['fresh'])
        expect(readQuarantinedStates(storage, NAME)).toEqual([
            expect.objectContaining({
                reason: 'migrate-failed',
                storedVersion: 1,
                codeVersion: 2,
                raw,
            }),
        ])
        expect(logger.critical).toHaveBeenCalledTimes(1)
    })

    it('quarantines when an async migrate rejects', async () => {
        const raw = stored({ list: ['a'] }, 1)
        storage.setItem(NAME, raw)

        const store = createItemsStore(storage, {
            migrate: () => Promise.reject(new Error('bad shape')),
        })
        await vi.waitFor(() => expect(store.persist.hasHydrated()).toBe(true))

        expect(store.getState().items).toEqual([])
        expect(readQuarantinedStates(storage, NAME)[0]?.raw).toBe(raw)
    })

    it('quarantines a blob that does not parse', () => {
        storage.setItem(NAME, '{not json')

        const store = createItemsStore(storage, {})

        expect(store.getState().items).toEqual([])
        expect(readQuarantinedStates(storage, NAME)).toEqual([
            expect.objectContaining({ reason: 'unreadable', raw: '{not json' }),
        ])
    })

    it('quarantines when merge throws and keeps the current state', () => {
        const raw = stored({ items: ['a'] }, 2)
        storage.setItem(NAME, raw)

        const store = createItemsStore(storage, {
            merge: () => {
                throw new Error('bad merge')
            },
        })

        expect(store.getState().items).toEqual([])
        expect(readQuarantinedStates(storage, NAME)).toEqual([
            expect.objectContaining({ reason: 'merge-failed', raw }),
        ])
    })

    it('quarantines an older blob when the store has no migrate', () => {
        const raw = stored({ items: ['a'] }, 1)
        storage.setItem(NAME, raw)

        const store = createItemsStore(storage, {})

        expect(store.getState().items).toEqual([])
        expect(readQuarantinedStates(storage, NAME)).toEqual([
            expect.objectContaining({ reason: 'missing-migrate', raw }),
        ])
    })

    it('copies a newer blob aside before an older build rewrites it, and only warns', () => {
        const raw = stored({ items: ['a'] }, 3)
        storage.setItem(NAME, raw)

        const store = createItemsStore(storage, {
            migrate: state => state as { items: string[] },
        })

        expect(store.getState().items).toEqual(['a'])
        expect(JSON.parse(storage.getItem(NAME)!).version).toBe(2)
        expect(readQuarantinedStates(storage, NAME)).toEqual([
            expect.objectContaining({ reason: 'newer-version', raw }),
        ])
        expect(logger.warn).toHaveBeenCalledTimes(1)
        expect(logger.critical).not.toHaveBeenCalled()
    })

    it('copies the same failing blob only once across launches', () => {
        storage.setItem(NAME, '{not json')

        createItemsStore(storage, {})
        createItemsStore(storage, {})

        expect(readQuarantinedStates(storage, NAME)).toHaveLength(1)
    })

    it('keeps earlier quarantined blobs when a later one is added', () => {
        storage.setItem(NAME, '{first')
        createItemsStore(storage, {})
        storage.setItem(NAME, '{second')
        createItemsStore(storage, {})

        expect(
            readQuarantinedStates(storage, NAME).map(entry => entry.raw),
        ).toEqual(['{first', '{second'])
    })

    it('keeps a damaged quarantine record as an entry instead of overwriting it', () => {
        storage.setItem(quarantineKeyFor(NAME), 'garbage')
        storage.setItem(NAME, '{not json')

        createItemsStore(storage, {})

        expect(
            readQuarantinedStates(storage, NAME).map(entry => entry.raw),
        ).toEqual(['garbage', '{not json'])
    })

    it('drops writes for the session when the blob cannot be copied aside', () => {
        const raw = stored({ list: ['a'] }, 1)
        storage.setItem(NAME, raw)
        const failingCopy: QuarantinableStorage = {
            ...storage,
            setItem: (key, value) => {
                if (key === quarantineKeyFor(NAME)) throw new Error('full')
                storage.setItem(key, value)
            },
        }

        const store = createItemsStore(failingCopy, {
            migrate: () => {
                throw new Error('bad shape')
            },
        })
        store.getState().add('fresh')

        expect(storage.getItem(NAME)).toBe(raw)
        expect(logger.critical).toHaveBeenCalledTimes(1)
    })

    it('drops writes for the session when the stored blob cannot be read', () => {
        storage.setItem(NAME, stored({ items: ['a'] }, 2))
        const unreadable: QuarantinableStorage = {
            ...storage,
            getItem: () => {
                throw new Error('decrypt failed')
            },
        }

        const store = createItemsStore(unreadable, {})
        store.getState().add('fresh')

        expect(JSON.parse(storage.data.get(NAME)!).state.items).toEqual(['a'])
    })

    it('clearStorage removes the quarantined copies with the store', () => {
        storage.setItem(NAME, '{not json')
        storage.setItem(quarantineKeyFor('other-store'), '[]')
        const store = createItemsStore(storage, {})

        store.persist.clearStorage()

        expect([...storage.data.keys()]).toEqual([
            quarantineKeyFor('other-store'),
        ])
    })

    it('resolves the storage once, when the store is created', () => {
        const getStorage = vi.fn(() => storage)
        const store = create<ItemsState>()(
            guardedPersist(
                set => ({
                    items: [],
                    add: item =>
                        set(state => ({ items: [...state.items, item] })),
                }),
                { name: NAME, storage: getStorage },
            ),
        )

        store.getState().add('a')
        store.getState().add('b')

        expect(getStorage).toHaveBeenCalledTimes(1)
    })

    it('leaves the store unpersisted when the storage factory throws', () => {
        const store = createItemsStore(storage, {
            storage: () => {
                throw new Error('no provider')
            },
        })

        store.getState().add('a')

        expect(store.getState().items).toEqual(['a'])
        expect(storage.data.size).toBe(0)
    })

    it('round-trips through a custom serializer', () => {
        const store = createItemsStore(storage, {
            serialize: value => `x${JSON.stringify(value)}`,
            deserialize: raw => JSON.parse(raw.slice(1)),
        })
        store.getState().add('a')

        const reloaded = createItemsStore(storage, {
            serialize: value => `x${JSON.stringify(value)}`,
            deserialize: raw => JSON.parse(raw.slice(1)),
        })

        expect(storage.getItem(NAME)?.startsWith('x')).toBe(true)
        expect(reloaded.getState().items).toEqual(['a'])
    })
})

describe('guardedPersist snapshots', () => {
    let storage: ReturnType<typeof createMemoryStorage>
    const SNAPSHOT_KEY = snapshotKeyFor(NAME)
    const DISPLACED_KEY = displacedKeyFor(SNAPSHOT_KEY)
    const LAUNCHES_KEY = snapshotLaunchesKeyFor(SNAPSHOT_KEY)
    const DAY_MS = 86_400_000
    const subject = {
        mechanism: 'persisted-store',
        migrationId: migrationId(`${NAME}/v2`),
    } as const
    const v1Raw = stored({ list: ['a', 'b'] }, 1)
    const migrateList = (state: unknown) => ({
        items: (state as { list: string[] }).list,
    })

    const snapshotEntries = () =>
        JSON.parse(storage.getItem(SNAPSHOT_KEY)!).entries as Record<
            string,
            string
        >

    beforeEach(() => {
        vi.clearAllMocks()
        resetSnapshotLaunchNotes()
        storage = createMemoryStorage()
    })

    it('holds the original blob under <name>::snapshot before migrate runs', () => {
        storage.setItem(NAME, v1Raw)
        let heldInsideMigrate: Nullable<string> = null

        createItemsStore(storage, {
            migrate: state => {
                heldInsideMigrate = storage.getItem(SNAPSHOT_KEY)
                return migrateList(state)
            },
        })

        expect(JSON.parse(heldInsideMigrate!).entries).toEqual({
            [NAME]: v1Raw,
        })
    })

    it('can restore a migration killed at its first write', () => {
        storage.setItem(NAME, v1Raw)
        let snapshotAtFirstWrite: Nullable<string> = null
        const dying: QuarantinableStorage = {
            ...storage,
            setItem: (key, value) => {
                if (key === NAME) {
                    snapshotAtFirstWrite = storage.getItem(SNAPSHOT_KEY)
                    storage.setItem(NAME, 'half-written')
                    throw new Error('killed')
                }
                storage.setItem(key, value)
            },
        }

        createItemsStore(dying, { migrate: migrateList })

        expect(JSON.parse(snapshotAtFirstWrite!).entries[NAME]).toBe(v1Raw)
        const result = restoreSnapshot({
            subject,
            notes: storage,
            snapshotKey: SNAPSHOT_KEY,
            target: storage,
            now: Date.now(),
        })
        expect(result).toEqual({ status: 'read', value: 1 })
        expect(storage.getItem(NAME)).toBe(v1Raw)
    })

    it('restores the earliest bytes after a migration that succeeded into a worse shape', () => {
        storage.setItem(NAME, v1Raw)
        const lossy = { migrate: () => ({ items: [] }) }
        createItemsStore(storage, lossy)
        const migratedRaw = storage.getItem(NAME)!
        expect(JSON.parse(migratedRaw).state.items).toEqual([])

        const result = restoreSnapshot({
            subject,
            notes: storage,
            snapshotKey: SNAPSHOT_KEY,
            target: storage,
            now: Date.now(),
        })

        expect(result).toEqual({ status: 'read', value: 1 })
        expect(storage.getItem(NAME)).toBe(v1Raw)
        expect(JSON.parse(storage.getItem(DISPLACED_KEY)!).entries).toEqual({
            [NAME]: migratedRaw,
        })

        createItemsStore(storage, lossy)
        expect(snapshotEntries()).toEqual({ [NAME]: v1Raw })
    })

    it('does not migrate and boots on defaults when the copy cannot be written', () => {
        storage.setItem(NAME, v1Raw)
        const migrate = vi.fn(migrateList)
        const full: QuarantinableStorage = {
            ...storage,
            setItem: (key, value) => {
                if (key === SNAPSHOT_KEY) throw new Error('disk full')
                storage.setItem(key, value)
            },
        }

        const store = createItemsStore(full, { migrate })
        store.getState().add('fresh')

        expect(migrate).not.toHaveBeenCalled()
        expect(store.getState().items).toEqual(['fresh'])
        expect(storage.getItem(NAME)).toBe(v1Raw)
        expect(readQuarantinedStates(storage, NAME)).toEqual([])
    })

    it.each([
        ['the blob is already at the code version', stored({ items: [] }, 2)],
        ['the blob is from a newer build', stored({ items: [] }, 3)],
    ])('takes no snapshot when %s', (_name, raw) => {
        storage.setItem(NAME, raw)

        createItemsStore(storage, { migrate: state => state as ItemsState })

        expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
    })

    it('takes no snapshot when the store has no migrate, since the blob is quarantined', () => {
        storage.setItem(NAME, v1Raw)

        createItemsStore(storage, {})

        expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
    })

    it('takes no snapshot on a fresh install', () => {
        const store = createItemsStore(storage, { migrate: migrateList })
        store.getState().add('a')

        expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
    })

    it('clearStorage removes the snapshot, its displaced copy and its launch count', () => {
        storage.setItem(NAME, v1Raw)
        const store = createItemsStore(storage, { migrate: migrateList })
        storage.setItem(DISPLACED_KEY, '{}')
        storage.setItem(LAUNCHES_KEY, '2')
        storage.setItem(snapshotKeyFor('other-store'), '{}')

        store.persist.clearStorage()

        expect([...storage.data.keys()]).toEqual([
            snapshotKeyFor('other-store'),
        ])
    })

    describe('release', () => {
        const seedDueSnapshot = () => {
            storage.setItem(
                SNAPSHOT_KEY,
                JSON.stringify({
                    takenAt: Date.now() - 31 * DAY_MS,
                    entries: { [NAME]: v1Raw },
                }),
            )
            storage.setItem(LAUNCHES_KEY, '4')
        }

        it('releases at the first hydration once old enough and launched enough', () => {
            storage.setItem(NAME, stored({ items: ['a'] }, 2))
            seedDueSnapshot()

            createItemsStore(storage, {})

            expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
            expect(storage.getItem(LAUNCHES_KEY)).toBeNull()
        })

        it('keeps the snapshot while the store has no blob at the code version on disk', () => {
            seedDueSnapshot()

            createItemsStore(storage, {})

            expect(storage.getItem(SNAPSHOT_KEY)).not.toBeNull()
            expect(storage.getItem(LAUNCHES_KEY)).toBe('5')
        })

        it('waits for a rehydrate that reads the blob when the first read found none', async () => {
            seedDueSnapshot()
            const store = createItemsStore(storage, {})
            expect(storage.getItem(SNAPSHOT_KEY)).not.toBeNull()

            storage.setItem(NAME, stored({ items: ['a'] }, 2))
            await store.persist.rehydrate()

            expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
            expect(storage.getItem(LAUNCHES_KEY)).toBeNull()
        })

        it('counts the launch once across the hydration that read nothing and the rehydrate', async () => {
            storage.setItem(
                SNAPSHOT_KEY,
                JSON.stringify({
                    takenAt: Date.now(),
                    entries: { [NAME]: v1Raw },
                }),
            )
            const store = createItemsStore(storage, {})

            storage.setItem(NAME, stored({ items: ['a'] }, 2))
            await store.persist.rehydrate()

            expect(storage.getItem(LAUNCHES_KEY)).toBe('1')
        })

        it('does not release in the launch a migration runs under a snapshot that is already due', () => {
            storage.setItem(NAME, v1Raw)
            seedDueSnapshot()
            const held = storage.getItem(SNAPSHOT_KEY)

            createItemsStore(storage, { migrate: migrateList })

            expect(JSON.parse(storage.getItem(NAME)!).version).toBe(2)
            expect(storage.getItem(SNAPSHOT_KEY)).toBe(held)
            expect(storage.getItem(LAUNCHES_KEY)).toBe('1')
        })

        it('keeps the snapshot when that hydration quarantined', () => {
            storage.setItem(NAME, stored({ items: ['a'] }, 2))
            seedDueSnapshot()

            createItemsStore(storage, {
                merge: () => {
                    throw new Error('bad merge')
                },
            })

            expect(readQuarantinedStates(storage, NAME)).toHaveLength(1)
            expect(storage.getItem(SNAPSHOT_KEY)).not.toBeNull()
        })

        it("still runs the store's own onRehydrateStorage callback", () => {
            storage.setItem(NAME, stored({ items: ['a'] }, 2))
            const onDone = vi.fn()

            createItemsStore(storage, { onRehydrateStorage: () => onDone })

            expect(onDone).toHaveBeenCalledOnce()
        })
    })

    it('copies nothing when created without the snapshot kit', () => {
        storage.setItem(NAME, v1Raw)
        const plain = createGuardedPersist({ critical: vi.fn(), warn: vi.fn() })

        create<ItemsState>()(
            plain(
                set => ({
                    items: [],
                    add: item =>
                        set(state => ({ items: [...state.items, item] })),
                }),
                {
                    name: NAME,
                    storage: () => storage,
                    version: 2,
                    partialize: state => ({ items: state.items }),
                    migrate: migrateList,
                },
            ),
        )

        expect(storage.getItem(SNAPSHOT_KEY)).toBeNull()
    })
})

describe('guardedPersist writes blocked', () => {
    let storage: ReturnType<typeof createMemoryStorage>
    const v1Raw = stored({ list: ['a'] }, 1)

    beforeEach(() => {
        vi.clearAllMocks()
        storage = createMemoryStorage()
    })

    it('reports an unreadable blob', () => {
        storage.setItem(NAME, stored({ items: ['a'] }, 2))
        const onWritesBlocked = vi.fn()
        const unreadable: QuarantinableStorage = {
            ...storage,
            getItem: () => {
                throw new Error('decrypt failed')
            },
        }

        createItemsStore(unreadable, { onWritesBlocked })

        expect(onWritesBlocked).toHaveBeenCalledExactlyOnceWith('unreadable')
    })

    it('reports a quarantine copy that could not be written', () => {
        storage.setItem(NAME, v1Raw)
        const onWritesBlocked = vi.fn()
        const failingCopy: QuarantinableStorage = {
            ...storage,
            setItem: (key, value) => {
                if (key === quarantineKeyFor(NAME)) throw new Error('full')
                storage.setItem(key, value)
            },
        }

        createItemsStore(failingCopy, {
            onWritesBlocked,
            migrate: () => {
                throw new Error('bad shape')
            },
        })

        expect(onWritesBlocked).toHaveBeenCalledExactlyOnceWith(
            'quarantine-failed',
        )
    })

    it('reports a snapshot that could not be taken', () => {
        storage.setItem(NAME, v1Raw)
        const onWritesBlocked = vi.fn()
        const full: QuarantinableStorage = {
            ...storage,
            setItem: (key, value) => {
                if (key === snapshotKeyFor(NAME)) throw new Error('disk full')
                storage.setItem(key, value)
            },
        }

        createItemsStore(full, {
            onWritesBlocked,
            migrate: () => ({ items: [] }),
        })

        expect(onWritesBlocked).toHaveBeenCalledExactlyOnceWith(
            'snapshot-failed',
        )
    })

    it('does not fail hydration when the observer throws', () => {
        storage.setItem(NAME, stored({ items: ['a'] }, 2))
        const unreadable: QuarantinableStorage = {
            ...storage,
            getItem: () => {
                throw new Error('decrypt failed')
            },
        }

        const store = createItemsStore(unreadable, {
            onWritesBlocked: () => {
                throw new Error('observer')
            },
        })

        expect(store.persist.hasHydrated()).toBe(true)
    })

    it('writes again once a later hydration reads the blob', async () => {
        const raw = stored({ items: ['a'] }, 2)
        storage.setItem(NAME, raw)
        let isReadable = false
        const flaky = {
            ...storage,
            getItem: (key: string) => {
                if (key === NAME && !isReadable) throw new Error('locked')
                return storage.getItem(key)
            },
        }
        const store = createItemsStore(flaky, {})
        store.getState().add('lost')
        expect(storage.getItem(NAME)).toBe(raw)

        isReadable = true
        await store.persist.rehydrate()
        store.getState().add('kept')

        expect(JSON.parse(storage.getItem(NAME)!).state.items).toEqual([
            'a',
            'kept',
        ])
    })
})

describe('guardedPersist run reporting', () => {
    let storage: ReturnType<typeof createMemoryStorage>
    const v1Raw = stored({ list: ['a'] }, 1)
    const migrateList = (state: unknown) => ({
        items: (state as { list: string[] }).list,
    })
    const quiet = { critical: vi.fn(), warn: vi.fn() }
    const kit = {
        take: vi.fn(),
        noteLaunch: vi.fn(),
        releaseIfDue: vi.fn(),
        discard: vi.fn(),
    }

    const createStore = (
        reportRun: ReturnType<typeof vi.fn>,
        options: Partial<
            GuardedPersistOptions<ItemsState, { items: string[] }>
        >,
        snapshots: typeof kit | undefined = kit,
    ) =>
        create<ItemsState>()(
            createGuardedPersist(
                quiet,
                snapshots,
                reportRun,
            )(
                set => ({
                    items: [],
                    add: item =>
                        set(state => ({ items: [...state.items, item] })),
                }),
                {
                    name: NAME,
                    storage: () => storage,
                    version: 2,
                    partialize: state => ({ items: state.items }),
                    ...options,
                },
            ),
        )

    beforeEach(() => {
        vi.clearAllMocks()
        storage = createMemoryStorage()
    })

    it('reports applied with the counts the store supplies', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        createStore(reportRun, {
            migrate: migrateList,
            migrationCounts: (persisted, migrated, from) => ({
                seen: (persisted as { list: string[] }).list.length,
                changed: migrated.items.length + from,
            }),
        })

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(
            NAME,
            2,
            { outcome: 'applied' },
            { seen: 1, changed: 2 },
        )
    })

    it('still reports applied, without counts, when the counts throw', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        const store = createStore(reportRun, {
            migrate: migrateList,
            migrationCounts: () => {
                throw new Error('bad counts')
            },
        })

        expect(store.getState().items).toEqual(['a'])
        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'applied',
        })
    })

    it('reports failed when migrate throws', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        createStore(reportRun, {
            migrate: () => {
                throw new Error('bad shape')
            },
        })

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'failed',
            reason: 'threw',
        })
    })

    it('reports failed when an async migrate rejects', async () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        const store = createStore(reportRun, {
            migrate: () => Promise.reject(new Error('bad shape')),
        })
        await vi.waitFor(() => expect(store.persist.hasHydrated()).toBe(true))

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'failed',
            reason: 'threw',
        })
    })

    it('reports applied with counts when an async migrate resolves', async () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        const store = createStore(reportRun, {
            migrate: state => Promise.resolve(migrateList(state)),
            migrationCounts: () => ({ seen: 7 }),
        })
        await vi.waitFor(() => expect(store.persist.hasHydrated()).toBe(true))

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(
            NAME,
            2,
            { outcome: 'applied' },
            { seen: 7 },
        )
    })

    it('reports failed, not applied, when the migrated state cannot be written back', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()
        const write = storage.setItem
        vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
            if (key === NAME) throw new Error('disk full')
            return write(key, value)
        })

        createStore(reportRun, {
            migrate: migrateList,
            migrationCounts: () => ({ seen: 1 }),
        })

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'failed',
            reason: 'write-failed',
        })
    })

    it('reports failed when the store has no migrate', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()

        createStore(reportRun, {})

        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'failed',
            reason: 'threw',
        })
    })

    it('reports deferred when the snapshot could not be taken', () => {
        storage.setItem(NAME, v1Raw)
        const reportRun = vi.fn()
        const migrate = vi.fn(migrateList)

        createStore(
            reportRun,
            { migrate },
            {
                ...kit,
                take: () => {
                    throw new Error('disk full')
                },
            },
        )

        expect(migrate).not.toHaveBeenCalled()
        expect(reportRun).toHaveBeenCalledExactlyOnceWith(NAME, 2, {
            outcome: 'deferred',
            reason: 'write-failed',
        })
    })

    it.each([
        ['at the code version', stored({ items: [] }, 2)],
        ['from a newer build', stored({ items: [] }, 3)],
    ])('reports nothing when the blob is %s', (_name, raw) => {
        storage.setItem(NAME, raw)
        const reportRun = vi.fn()

        createStore(reportRun, { migrate: state => state as ItemsState })

        expect(reportRun).not.toHaveBeenCalled()
    })

    it('does not let a throwing reporter fail the migration', () => {
        storage.setItem(NAME, v1Raw)

        const store = createStore(
            vi.fn(() => {
                throw new Error('reporter')
            }),
            { migrate: migrateList },
        )

        expect(store.getState().items).toEqual(['a'])
    })
})

describe('isPersistedStoreIntact', () => {
    let storage: ReturnType<typeof createMemoryStorage>

    beforeEach(() => {
        vi.clearAllMocks()
        storage = createMemoryStorage()
    })

    it.each([
        ['nothing is stored', null],
        ['the blob restores', stored({ items: ['a'] }, 2)],
    ])('is true when %s', (_case, raw) => {
        if (raw !== null) storage.setItem(NAME, raw)

        createItemsStore(storage, {})

        expect(isPersistedStoreIntact(storage, NAME)).toBe(true)
    })

    it('stays false after a quarantine, when later launches hydrate cleanly on defaults', async () => {
        storage.setItem(NAME, '{not json')
        const store = createItemsStore(storage, {})
        expect(isPersistedStoreIntact(storage, NAME)).toBe(false)

        store.getState().add('fresh')
        await store.persist.rehydrate()

        expect(isPersistedStoreIntact(storage, NAME)).toBe(false)
    })

    it('is false while writes are blocked, until a hydration reads the blob', async () => {
        storage.setItem(NAME, stored({ items: ['a'] }, 2))
        let isReadable = false
        const flaky = {
            ...storage,
            getItem: (key: string) => {
                if (key === NAME && !isReadable) throw new Error('locked')
                return storage.getItem(key)
            },
        }
        const store = createItemsStore(flaky, {})
        expect(isPersistedStoreIntact(flaky, NAME)).toBe(false)

        isReadable = true
        await store.persist.rehydrate()

        expect(isPersistedStoreIntact(flaky, NAME)).toBe(true)
    })

    it('is false when the quarantine record cannot be read', () => {
        storage.setItem(quarantineKeyFor(NAME), 'garbage')

        expect(isPersistedStoreIntact(storage, NAME)).toBe(false)
    })

    // A storage that verifies its records reads a rejected one as absent.
    it('is false when the blob is listed but reads as absent', () => {
        storage.setItem(NAME, stored({ items: ['a'] }, 2))
        const rejecting = {
            ...storage,
            getItem: (key: string) =>
                key === NAME ? null : storage.getItem(key),
        }

        createItemsStore(rejecting, {})

        expect(isPersistedStoreIntact(rejecting, NAME)).toBe(false)
    })

    it('is false, without throwing, when the blob can no longer be read', () => {
        const throwing = {
            ...storage,
            getItem: (key: string) => {
                if (key === NAME) throw new Error('locked')
                return storage.getItem(key)
            },
        }

        expect(isPersistedStoreIntact(throwing, NAME)).toBe(false)
    })

    it('is false, without throwing, when the keys cannot be listed', () => {
        const throwing = {
            ...storage,
            getAllKeys: (): string[] => {
                throw new Error('locked')
            },
        }

        expect(isPersistedStoreIntact(throwing, NAME)).toBe(false)
    })
})

describe('readQuarantine', () => {
    const entry = {
        reason: 'unreadable',
        storedVersion: 1,
        codeVersion: 2,
        quarantinedAt: 10,
        raw: 'blob',
    }

    it('reads the entries without writing', () => {
        const storage = createMemoryStorage()
        storage.data.set(quarantineKeyFor(NAME), JSON.stringify([entry]))
        const setItem = vi.spyOn(storage, 'setItem')
        const removeItem = vi.spyOn(storage, 'removeItem')

        const result = readQuarantine(storage, NAME)

        expect(result).toEqual({ status: 'read', value: [entry] })
        expect(setItem).not.toHaveBeenCalled()
        expect(removeItem).not.toHaveBeenCalled()
    })

    it('is absent when nothing was quarantined', () => {
        expect(readQuarantine(createMemoryStorage(), NAME)).toEqual({
            status: 'absent',
        })
    })

    it('fails as corrupt when the stored value is not an array', () => {
        const storage = createMemoryStorage()
        storage.data.set(quarantineKeyFor(NAME), '{"not":"an array"}')

        expect(readQuarantine(storage, NAME)).toEqual({
            status: 'failed',
            reason: 'corrupt',
        })
    })

    it('fails as unavailable when the storage throws', () => {
        const storage: QuarantinableStorage = {
            getItem: () => {
                throw new Error('locked')
            },
            setItem: vi.fn(),
            removeItem: vi.fn(),
        }

        expect(readQuarantine(storage, NAME)).toEqual({
            status: 'failed',
            reason: 'unavailable',
        })
    })
})
