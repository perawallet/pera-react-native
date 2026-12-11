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

import { describe, it, vi } from 'vitest'
import { expectStoreFixture } from '@perawallet/wallet-core-shared/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useCollectiblePreferencesStore } from '../collectible-preferences-store'
import v1 from '../__fixtures__/collectible-preferences-store/v1.json'

const memoryStore = new Map<string, string>()
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: (key: string) => memoryStore.get(key) ?? null,
            setItem: (key: string, value: string) => {
                memoryStore.set(key, value)
            },
            removeItem: (key: string) => {
                memoryStore.delete(key)
            },
        },
    }),
}))

describe('collectible-preferences-store migration', () => {
    it.each([{ fixture: v1, expected: v1.state }])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useCollectiblePreferencesStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
