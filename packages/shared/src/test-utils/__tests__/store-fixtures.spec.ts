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

import { describe, expect, it } from 'vitest'
import { create } from 'zustand'
import {
    createGuardedPersist,
    type GuardedPersistOptions,
    type QuarantinableStorage,
} from '../../utils/guarded-persist-core'
import { expectStoreFixture, hydrateStoreFixture } from '../store-fixtures'

const NAME = 'demo-store'

type DemoState = {
    items: string[]
    add: (item: string) => void
}

const guardedPersist = createGuardedPersist({
    critical() {},
    warn() {},
})

const createMemoryStorage = (): QuarantinableStorage => {
    const data = new Map<string, string>()
    return {
        getItem: key => data.get(key) ?? null,
        setItem: (key, value) => {
            data.set(key, value)
        },
        removeItem: key => {
            data.delete(key)
        },
    }
}

const createDemoStore = (
    storage: QuarantinableStorage,
    options: Partial<GuardedPersistOptions<DemoState, { items: string[] }>>,
) =>
    create<DemoState>()(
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

describe('hydrateStoreFixture', () => {
    it('restores a current-version fixture without quarantining it', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {})

        const result = await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['a'] }, version: 2 },
        })

        expect(result.quarantined).toEqual([])
        expect(result.persisted).toEqual({ items: ['a'] })
    })

    it('runs an older fixture through migrate', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {
            migrate: state => ({ items: (state as { list: string[] }).list }),
        })

        const result = await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { list: ['a', 'b'] }, version: 1 },
        })

        expect(result.quarantined).toEqual([])
        expect(result.persisted).toEqual({ items: ['a', 'b'] })
    })

    it('reports an older fixture the store cannot migrate as quarantined, with the defaults left', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {})

        const result = await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['a'] }, version: 1 },
        })

        expect(result.quarantined).toEqual([
            expect.objectContaining({ reason: 'missing-migrate' }),
        ])
        expect(result.persisted).toEqual({ items: [] })
    })

    it('carries no quarantine entry over from an earlier call', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {})
        await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['a'] }, version: 1 },
        })

        const result = await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['b'] }, version: 2 },
        })

        expect(result.quarantined).toEqual([])
        expect(result.persisted).toEqual({ items: ['b'] })
    })

    it('drops function values from the slice when the store has no partialize', async () => {
        const storage = createMemoryStorage()
        const store = create<DemoState>()(
            guardedPersist(
                set => ({
                    items: [],
                    add: item =>
                        set(state => ({ items: [...state.items, item] })),
                }),
                { name: NAME, storage: () => storage, version: 2 },
            ),
        )

        const result = await hydrateStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['a'] }, version: 2 },
        })

        expect(result.persisted).toEqual({ items: ['a'] })
    })
})

describe('expectStoreFixture', () => {
    const migrate = (state: unknown) => ({
        items: (state as { list: string[] }).list,
    })

    it('passes when the fixture hydrates to exactly the expected slice', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, { migrate })

        const check = expectStoreFixture({
            store,
            storage,
            fixture: { state: { list: ['a', 'b'] }, version: 1 },
            expected: { items: ['a', 'b'] },
        })

        await expect(check).resolves.toBeUndefined()
    })

    it('fails when migrate drops a value the expected slice carries', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {
            migrate: state => ({
                items: (state as { list: string[] }).list.slice(1),
            }),
        })

        const check = expectStoreFixture({
            store,
            storage,
            fixture: { state: { list: ['a', 'b'] }, version: 1 },
            expected: { items: ['a', 'b'] },
        })

        await expect(check).rejects.toThrow(/strictly equal/)
    })

    it('fails when the fixture is quarantined, even if the expected slice is the defaults', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {})

        const check = expectStoreFixture({
            store,
            storage,
            fixture: { state: { items: ['a'] }, version: 1 },
            expected: { items: [] },
        })

        await expect(check).rejects.toThrow(/deeply equal \[\]/)
    })

    it('fails when the hydrated slice has a field the expected slice lacks', async () => {
        const storage = createMemoryStorage()
        const store = createDemoStore(storage, {
            migrate: state => ({ ...(state as object), items: ['a'] }),
            partialize: state => state as unknown as { items: string[] },
        })

        const check = expectStoreFixture({
            store,
            storage,
            fixture: { state: { stale: true }, version: 1 },
            expected: { items: ['a'] },
        })

        await expect(check).rejects.toThrow(/stale/)
    })
})
