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

import type { AccountsChainAdapter } from '@perawallet/wallet-core-accounts'
import type {
    ChainAdapterName,
    ChainModule,
} from '@perawallet/wallet-core-chain-contract'
import { fixtureAdapters } from '../adapters'
import type { Complete } from '../complete'
import { chainModule } from '../module'

describe('the fixture against a contract that gained something', () => {
    it('stops compiling on a new module member', () => {
        // @ts-expect-error the fixture module has no `added`
        const module: Complete<ChainModule & { added?: string }> = chainModule

        expectTypeOf(module).toBeObject()
    })

    it('stops compiling on a new optional adapter member', () => {
        // @ts-expect-error the fixture adapter has no `added`
        const adapter: Complete<AccountsChainAdapter & { added?: string }> =
            fixtureAdapters.accounts

        expectTypeOf(adapter).toBeObject()
    })

    it('stops compiling on a new registry name', () => {
        // @ts-expect-error no fixture adapter is named `staking`
        const adapters: Readonly<
            Record<ChainAdapterName | 'staking', { chainId: string }>
        > = fixtureAdapters

        expectTypeOf(adapters).toBeObject()
    })

    it('holds one adapter per registry name', () => {
        expectTypeOf<
            keyof typeof fixtureAdapters
        >().toEqualTypeOf<ChainAdapterName>()
    })
})
