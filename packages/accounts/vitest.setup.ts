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

import { beforeEach, vi } from 'vitest'
import { createChainRegistry } from '@perawallet/wallet-core-chain-contract'
import { registerFakeAssetsAdapter } from '@perawallet/wallet-core-assets/testing'
import { registerFakeAccountsChain } from './src/__tests__/fakeAccountsChain'

const kvStore = new Map<string, string>()
const keyValueStorage = {
    getItem: (key: string) => kvStore.get(key) ?? null,
    setItem: (key: string, value: string) => kvStore.set(key, value),
    getJSON: (key: string) => JSON.parse(kvStore.get(key) ?? 'null'),
    setJSON: (key: string, value: unknown) =>
        kvStore.set(key, JSON.stringify(value)),
    removeItem: (key: string) => {
        kvStore.delete(key)
    },
}

// One instance for the whole file: a store module re-imported after
// vi.resetModules must see what the test registered.
const chains = createChainRegistry()

// Tests read it back through `getProvider().key.store.remove`.
const removeKey = vi.fn()

// Answers every key with the caller's fallback, as an unfetched service does;
// a test retunes a value through `getNumberValue`.
const remoteConfig = {
    initializeRemoteConfig: vi.fn(() => Promise.resolve()),
    getStringValue: vi.fn((_key: string, fallback?: string) => fallback ?? ''),
    getBooleanValue: vi.fn(
        (_key: string, fallback?: boolean) => fallback ?? false,
    ),
    getNumberValue: vi.fn((_key: string, fallback?: number) => fallback ?? 0),
}

// `seedOf` and `canDerive` read the keystore snapshot when not handed one.
const keystore = { state: { keys: [] as unknown[] } }

vi.mock('@perawallet/wallet-extension-platform-driver', () => ({
    WithPlatformExtension: () => ({ keyValueStorage }),
    getPlatformServices: () => ({ keyValueStorage }),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage,
        chains,
        key: { store: { remove: removeKey } },
        remoteConfig,
        // Read before applying saved remote-config overrides.
        deviceInfo: {
            getDevicePlatform: () => 'ios',
            isStoreBuild: () => false,
        },
    }),
    getKeystoreStore: () => keystore,
    getKeystore: () => ({ ready: Promise.resolve() }),
    forgetRemovedKeys: vi.fn(() => true),
    compactKeystoreStorage: vi.fn(),
}))

// Hooks and the syncer resolve the chain through the registries.
beforeEach(() => {
    kvStore.clear()
    removeKey.mockReset()
    keystore.state.keys = []
    chains.reset()
    registerFakeAccountsChain()
    registerFakeAssetsAdapter()
})
