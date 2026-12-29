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

import { AppState } from 'react-native'
import {
    parseTypedJson,
    stringifyTypedJson,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister'
import type { DehydratedState } from '@tanstack/react-query'
import type {
    PersistedClient,
    Persister,
} from '@tanstack/react-query-persist-client'
import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'

// Existing installs saved their cache under this key.
export const QUERY_CACHE_STORAGE_KEY = 'REACT_QUERY_OFFLINE_CACHE'

const WRITE_INTERVAL_MS = 10_000

// The OS can suspend or kill an app in the background at any moment.
const BACKGROUND_WRITE_INTERVAL_MS = 1000

// Every dehydrate copies the state objects and stamps a new time, so only the
// parts a restore depends on are compared.
const isSameCache = (a: DehydratedState, b: DehydratedState): boolean =>
    a.queries.length === b.queries.length &&
    a.mutations.length === b.mutations.length &&
    a.queries.every(({ queryHash, state }, index) => {
        const other = b.queries[index]
        return (
            other?.queryHash === queryHash &&
            other.state.data === state.data &&
            other.state.dataUpdatedAt === state.dataUpdatedAt &&
            other.state.isInvalidated === state.isInvalidated
        )
    }) &&
    a.mutations.every(({ state }, index) => b.mutations[index]?.state === state)

/**
 * TanStack asks for a save on every query event, including those of queries
 * that are never persisted, and a save serializes the whole cache on the JS
 * thread. This one writes only when the persisted part changed.
 */
export const createQueryCachePersister = (
    storage: KeyValueStorageService,
    writeInterval = WRITE_INTERVAL_MS,
): Persister => {
    let written: Optional<DehydratedState>
    let pending: Optional<PersistedClient>
    let cancelScheduledWrite: Optional<() => void>

    const persister = createAsyncStoragePersister({
        storage,
        key: QUERY_CACHE_STORAGE_KEY,
        serialize: stringifyTypedJson,
        deserialize: parseTypedJson,
        // Throttled here instead: its own throttle cannot be flushed.
        throttleTime: 0,
        // Runs after a failed write, so the next event tries again.
        retry: () => {
            written = undefined
            return undefined
        },
    })

    const writePending = () => {
        cancelScheduledWrite?.()
        const client = pending
        pending = undefined
        if (!client || (written && isSameCache(written, client.clientState))) {
            return
        }
        written = client.clientState
        void persister.persistClient(client)
    }

    const scheduleWrite = () => {
        const timer = setTimeout(
            writePending,
            AppState.currentState === 'active'
                ? writeInterval
                : BACKGROUND_WRITE_INTERVAL_MS,
        )
        const subscription = AppState.addEventListener('change', state => {
            if (state !== 'active') writePending()
        })
        cancelScheduledWrite = () => {
            clearTimeout(timer)
            subscription.remove()
            cancelScheduledWrite = undefined
        }
    }

    return {
        ...persister,
        persistClient: client => {
            pending = client
            if (!cancelScheduledWrite) scheduleWrite()
        },
        removeClient: () => {
            cancelScheduledWrite?.()
            pending = undefined
            written = undefined
            return persister.removeClient()
        },
    }
}
