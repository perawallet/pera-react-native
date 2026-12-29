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

import { describe, it } from 'vitest'
import { expectStoreFixture } from '@perawallet/wallet-core-shared/test-utils'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { useDiscoverFavoritesStore } from '../useDiscoverFavoritesStore'
import v1 from '../__fixtures__/discover-favorites-store/v1.json'
import v2 from '../__fixtures__/discover-favorites-store/v2.json'
import v3 from '../__fixtures__/discover-favorites-store/v3.json'
import v4 from '../__fixtures__/discover-favorites-store/v4.json'
import v5 from '../__fixtures__/discover-favorites-store/v5.json'

describe('discover-favorites-store migration', () => {
    it.each([
        {
            fixture: v1,
            expected: {
                ...v1.state,
                visits: {},
                legacyImport: { status: 'pending', attempts: 0 },
            },
        },
        {
            fixture: v2,
            expected: {
                favorites: v2.state.favorites,
                favoriteOrder: v2.state.favoriteOrder,
                visits: {},
                legacyImport: { status: 'pending', attempts: 0 },
            },
        },
        {
            fixture: v3,
            expected: {
                favorites: v3.state.favorites,
                favoriteOrder: v3.state.favoriteOrder,
                visits: {},
                legacyImport: { status: 'done', attempts: 1 },
            },
        },
        { fixture: v4, expected: v4.state },
        { fixture: v5, expected: v5.state },
    ])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useDiscoverFavoritesStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
