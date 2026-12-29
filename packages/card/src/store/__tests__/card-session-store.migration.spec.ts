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
import { useCardSessionStore } from '../session-store'
import v1 from '../__fixtures__/card-session-store/v1.json'
import v2 from '../__fixtures__/card-session-store/v2.json'

const migratedFrom = (legacySession: string) => ({
    authenticatedScopeKeys: [],
    legacySession,
})

describe('card-session-store migration', () => {
    it.each([
        { fixture: v1, expected: migratedFrom('signed-in') },
        {
            fixture: { state: { isAuthenticated: false }, version: 1 },
            expected: migratedFrom('signed-out'),
        },
        {
            fixture: { state: { isAuthenticated: 'yes' }, version: 1 },
            expected: migratedFrom('unknown'),
        },
        {
            fixture: { state: null, version: 1 },
            expected: migratedFrom('unknown'),
        },
        { fixture: v2, expected: v2.state },
    ])(
        'hydrates a v$fixture.version blob to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useCardSessionStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
