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

import { vi } from 'vitest'

const store = new Map<string, string>()

// The real module pulls in expo-modules-core, which can't load under node.
vi.mock('expo-file-system', () => ({
    File: class {
        exists = false
        delete() {}
        async move() {}
    },
}))

vi.mock('@perawallet/wallet-extension-platform-driver', () => ({
    getPlatformServices: () => ({
        keyValueStorage: {
            getItem: (key: string) => store.get(key) ?? null,
            setItem: (key: string, value: string) => store.set(key, value),
            removeItem: (key: string) => {
                store.delete(key)
            },
        },
        database: {
            open: async () => ({ driver: null }),
            close: async () => {},
        },
    }),
}))
