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

import { describe, expect, it, vi } from 'vitest'
import { hydrateStoreFixture } from '@perawallet/wallet-core-shared/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useAssetPreferencesStore } from '../store'
import v2 from '../__fixtures__/asset-preferences-store/v2.json'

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

describe('asset-preferences-store migration', () => {
    it.each([v2])('hydrates the v$version fixture', async fixture => {
        const { persisted, defaults, quarantined } = await hydrateStoreFixture({
            store: useAssetPreferencesStore,
            storage: getProvider().keyValueStorage,
            fixture,
        })

        expect(quarantined).toEqual([])
        expect(persisted).not.toEqual(defaults)
    })
})
