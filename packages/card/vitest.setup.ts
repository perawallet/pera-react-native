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

const store = new Map<string, string>()

const keyValueStorage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => {
        store.delete(key)
    },
}

vi.mock('@perawallet/wallet-extension-platform-driver', () => ({
    WithPlatformExtension: () => ({ keyValueStorage }),
    getPlatformServices: () => ({ keyValueStorage }),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({ keyValueStorage }),
}))

// An in-memory keystore for the secrets the store and session write (the
// onboarding password, the session tokens). Specs that assert on the keystore
// calls mock the package themselves.
const secrets = new Map<string, Uint8Array>()

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret: async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
        secrets.set(id, new Uint8Array(bytes))
    },
    removeSecret: async (id: string) => {
        secrets.delete(id)
    },
    hasSecret: (id: string) => secrets.has(id),
    listSecretIds: (prefix: string) =>
        [...secrets.keys()].filter(id => id.startsWith(prefix)),
    withSecret: async <T>(
        id: string,
        handler: (bytes: Uint8Array) => T | Promise<T>,
    ) => {
        const bytes = secrets.get(id)
        return bytes ? handler(new Uint8Array(bytes)) : null
    },
    zeroBytes: (bytes: Uint8Array) => bytes.fill(0),
}))

beforeEach(() => {
    secrets.clear()
})
