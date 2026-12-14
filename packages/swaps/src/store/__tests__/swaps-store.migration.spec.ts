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
import { useSwapsStore } from '../store'
import v0 from '../__fixtures__/swaps-store/v0.json'
import v1 from '../__fixtures__/swaps-store/v1.json'

describe('swaps-store migration', () => {
    it.each([
        {
            fixture: v0,
            expected: { slippage: '0.5', isLocalCurrencyInput: true },
        },
        { fixture: v1, expected: v1.state },
    ])(
        'hydrates the v$fixture.version fixture to its migrated state',
        async ({ fixture, expected }) => {
            await expectStoreFixture({
                store: useSwapsStore,
                storage: getProvider().keyValueStorage,
                fixture,
                expected,
            })
        },
    )
})
