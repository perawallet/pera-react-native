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

import type { KeyStoreState } from '@algorandfoundation/keystore-core'
import { Store } from '@tanstack/store'

import {
    createMemoryKeyStore,
    type ConformanceKeyStore,
} from '@perawallet/wallet-core-conformance-core'

export type { ConformanceKeyStore }

const emptyStore = new Store<KeyStoreState>({ keys: [], status: 'idle' })
let latestStore: Store<KeyStoreState> | undefined

/**
 * What the provider mock's `getKeystoreStore()` returns: app code that reads
 * the live keystore (empty-signature fields) sees the suite's own keys. One
 * keystore per suite, so "latest" is that suite's; empty until one exists.
 */
export const latestConformanceKeystoreStore = (): Store<KeyStoreState> =>
    latestStore ?? emptyStore

/**
 * The app's shipped keystore is built on the React Native Keychain/MMKV driver,
 * which cannot load in Node. The in-memory one runs the same orchestrator and
 * the same WASM Falcon / XHD / Algo25 shim stack the app signs with, so the
 * conformance suites exercise the real cryptography headlessly.
 */
export const createConformanceKeyStore =
    async (): Promise<ConformanceKeyStore> => {
        const keyStore = await createMemoryKeyStore()
        latestStore = keyStore.store

        return keyStore
    }
