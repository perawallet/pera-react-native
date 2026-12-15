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

import { expect } from 'vitest'
import {
    readQuarantinedStates,
    type QuarantinableStorage,
    type QuarantinedState,
} from '../utils/guarded-persist-core'

/** The part of a zustand persist store `hydrateStoreFixture` drives; every `guardedPersist` store satisfies it. */
export type HydratableStore<S> = {
    getState(): S
    getInitialState(): S
    setState(state: S): void
    persist: {
        getOptions(): {
            name?: string
            partialize?: (state: S) => unknown
        }
        rehydrate(): Promise<void> | void
        clearStorage(): void
    }
}

export type StoreFixtureHydration = {
    /** The slice after hydration: through `partialize`, without function values. */
    persisted: unknown
    quarantined: QuarantinedState[]
}

export type HydrateStoreFixtureParams<S> = {
    store: HydratableStore<S>
    /** The storage the store persists to. */
    storage: QuarantinableStorage
    /** The `{ state, version }` blob a build wrote, as imported from its `v<K>.json`. */
    fixture: unknown
}

const dataOnly = (state: unknown): unknown =>
    Object.fromEntries(
        Object.entries(state as Record<string, unknown>).filter(
            ([, value]) => typeof value !== 'function',
        ),
    )

/** Runs a frozen persisted blob through the store's real read path (deserialize, `migrate`, `merge`). */
export const hydrateStoreFixture = async <S>({
    store,
    storage,
    fixture,
}: HydrateStoreFixtureParams<S>): Promise<StoreFixtureHydration> => {
    const { name, partialize } = store.persist.getOptions()
    if (name === undefined) {
        throw new Error('hydrateStoreFixture: the store has no persist name')
    }
    // persist's default partialize is the identity, so function values arrive here.
    const slice = (state: S): unknown =>
        dataOnly(partialize === undefined ? state : partialize(state))

    store.persist.clearStorage()
    store.setState(store.getInitialState())
    storage.setItem(name, JSON.stringify(fixture))
    await store.persist.rehydrate()

    return {
        persisted: slice(store.getState()),
        quarantined: readQuarantinedStates(storage, name),
    }
}

export type ExpectStoreFixtureParams<S> = HydrateStoreFixtureParams<S> & {
    /**
     * The whole persisted slice the fixture must hydrate to: every field it
     * carries, as `migrate` and `merge` should leave it. Comparing against the
     * defaults instead would pass a `migrate` that drops or mis-maps a field.
     */
    expected: unknown
}

export const expectStoreFixture = async <S>({
    expected,
    ...params
}: ExpectStoreFixtureParams<S>): Promise<void> => {
    const { persisted, quarantined } = await hydrateStoreFixture(params)

    expect(quarantined).toEqual([])
    expect(persisted).toStrictEqual(expected)
}
