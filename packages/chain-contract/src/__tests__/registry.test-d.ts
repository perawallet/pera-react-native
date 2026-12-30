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

import { describe, expectTypeOf, it } from 'vitest'
import type { ChainAdapterName } from '../adapter-names'
import { createChainAdapterRegistry } from '../registry'
import type { ChainId } from '../models/identity'

type TestAdapter = { chainId: ChainId }

describe('createChainAdapterRegistry', () => {
    it('only takes a name from the closed list', () => {
        expectTypeOf(createChainAdapterRegistry<TestAdapter>)
            .parameter(0)
            .toEqualTypeOf<ChainAdapterName>()
        // @ts-expect-error a new registry needs its name in CHAIN_ADAPTER_NAMES
        createChainAdapterRegistry<TestAdapter>('swaps')
    })
})
