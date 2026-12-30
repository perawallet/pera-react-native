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
import {
    migrations,
    runMigrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import type { PhishingListSourceId } from '../models'
import { FIXTURE_SNAPSHOT } from './fixtures'

const database = vi.hoisted(() => ({ current: null as Database | null }))
vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<object>()),
    getDatabase: () => database.current,
}))

// What a context has seeded is module state, so each case loads its own.
const load = async () => {
    vi.resetModules()
    const seed = await import('../seed')
    const { usePhishingListStore } = await import('../store/store')
    usePhishingListStore.getState().resetState()
    const activate = (source: PhishingListSourceId) =>
        usePhishingListStore.getState().activateGeneration(source, {
            generation: 1,
            refreshedAt: 1,
            origin: 'downloaded',
        })
    return { ...seed, activate }
}

const track = (promise: Promise<void>) => {
    const state = { isSettled: false }
    void promise.then(() => {
        state.isSettled = true
    })
    return state
}

describe('whenPhishingListsReady', () => {
    let teardown: () => void

    beforeEach(async () => {
        const test = createTestDatabase()
        database.current = test.db
        teardown = test.teardown
        await runMigrations(test.db, migrations)
    })

    afterEach(() => {
        vi.useRealTimers()
        teardown()
    })

    it('waits for a seed running in this context', async () => {
        const { ensurePhishingListsSeeded, whenPhishingListsReady } =
            await load()
        let release: () => void = () => {}
        const gate = new Promise<void>(resolve => {
            release = resolve
        })
        const seeding = ensurePhishingListsSeeded({
            loadSnapshot: async () => {
                await gate
                return FIXTURE_SNAPSHOT
            },
        })
        const ready = track(whenPhishingListsReady())

        await Promise.resolve()
        expect(ready.isSettled).toBe(false)
        release()
        await seeding

        await vi.waitFor(() => expect(ready.isSettled).toBe(true))
    })

    it('resolves when that seed fails, and at once afterwards', async () => {
        const { ensurePhishingListsSeeded, whenPhishingListsReady } =
            await load()
        const seeding = ensurePhishingListsSeeded({
            loadSnapshot: async () => {
                throw new Error('no snapshot')
            },
        })

        await expect(whenPhishingListsReady()).resolves.toBeUndefined()
        await expect(seeding).rejects.toThrow('no snapshot')
        await expect(whenPhishingListsReady()).resolves.toBeUndefined()
    })

    it('gives a hung seed 30 seconds from its start', async () => {
        vi.useFakeTimers()
        const {
            ensurePhishingListsSeeded,
            whenPhishingListsReady,
            SEED_WAIT_TIMEOUT_MS,
        } = await load()
        void ensurePhishingListsSeeded({
            loadSnapshot: () => new Promise(() => {}),
        })
        await vi.advanceTimersByTimeAsync(20_000)
        const ready = track(whenPhishingListsReady())

        await vi.advanceTimersByTimeAsync(SEED_WAIT_TIMEOUT_MS - 20_001)
        expect(ready.isSettled).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect(ready.isSettled).toBe(true)
    })

    it('resolves at once where nothing seeds but every list has a copy', async () => {
        const { whenPhishingListsReady, activate } = await load()
        activate('metamask')
        activate('polkadot')
        activate('mew-darklist')

        await expect(whenPhishingListsReady()).resolves.toBeUndefined()
    })

    it('waits where nothing seeds until the store gains every list', async () => {
        vi.useFakeTimers()
        const { whenPhishingListsReady, activate } = await load()
        const ready = track(whenPhishingListsReady())

        activate('metamask')
        activate('polkadot')
        await vi.advanceTimersByTimeAsync(0)
        expect(ready.isSettled).toBe(false)
        activate('mew-darklist')
        await vi.advanceTimersByTimeAsync(0)

        expect(ready.isSettled).toBe(true)
        expect(vi.getTimerCount()).toBe(0)
    })

    it('gives up on a copy that never arrives after 10 seconds', async () => {
        vi.useFakeTimers()
        const { whenPhishingListsReady, LIST_ARRIVAL_TIMEOUT_MS } = await load()
        const ready = track(whenPhishingListsReady())

        await vi.advanceTimersByTimeAsync(LIST_ARRIVAL_TIMEOUT_MS - 1)
        expect(ready.isSettled).toBe(false)
        await vi.advanceTimersByTimeAsync(1)

        expect(ready.isSettled).toBe(true)
    })
})
