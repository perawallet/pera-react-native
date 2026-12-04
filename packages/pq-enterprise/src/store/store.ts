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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
    guardedPersist,
    registerStore,
    type BaseStoreState,
    type Nullable,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { PqeConnection, PqeSession } from '../models'

const STORE_NAME = 'pq-enterprise-store'

type PqeState = {
    connection: Nullable<PqeConnection>
    /** Never persisted: a bearer token at rest would outlive the passkey that earned it. */
    session: Nullable<PqeSession>
}

type PqeActions = BaseStoreState & {
    setConnection: (connection: PqeConnection, session: PqeSession) => void
    setSession: (session: Nullable<PqeSession>) => void
    disconnect: () => void
}

export type PqeStore = PqeState & PqeActions

const initialState: PqeState = { connection: null, session: null }

export const usePqeStore: UseBoundStore<
    WithPersist<StoreApi<PqeStore>, unknown>
> = create<PqeStore>()(
    guardedPersist(
        set => ({
            ...initialState,
            setConnection: (connection, session) =>
                set({ connection, session }),
            setSession: session => set({ session }),
            disconnect: () => set(initialState),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 2,
            // A v1 connection holds a P-256 key this build can no longer open; its owner reconnects.
            migrate: () => ({ connection: null }),
            partialize: state => ({ connection: state.connection }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            usePqeStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => usePqeStore.getState().resetState(),
})
