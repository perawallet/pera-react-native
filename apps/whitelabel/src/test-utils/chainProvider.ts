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

import {
    addressCodecs,
    createChainRegistry,
} from '@perawallet/wallet-core-chain-contract'
import { algorandDescriptor } from '@perawallet/wallet-core-chain-algorand/descriptor'
import {
    algorandCapabilityDefaults,
    algorandCapabilityRestrictions,
} from '@packages/chain-algorand/src/capability-defaults'
import {
    evmCapabilityDefaultsOf,
    evmCapabilityRestrictionsOf,
} from '@packages/chain-ethereum/src/capability-defaults'
import { evmChainOf } from '@packages/chain-ethereum/src/chains/table'
import { createEvmAddressCodec } from '@packages/chain-ethereum/src/accounts/address-codec'

/**
 * A provider holding a real chain registry with Algorand, Ethereum and Base at
 * their shipped defaults. The real provider can't load under jsdom (its
 * keystore reaches native modules), and a mock factory that imported the chain
 * packages would wait on itself, as they import the provider. So a spec mocks
 * the module over a hoisted holder and fills it before its tests run:
 *
 * ```ts
 * const provider = vi.hoisted(() => ({ current: undefined as unknown }))
 * vi.mock('@perawallet/wallet-extension-provider', () => ({ getProvider: () => provider.current }))
 * beforeAll(() => { provider.current = createChainProvider() })
 * ```
 */
export const createChainProvider = () => {
    const chains = createChainRegistry()
    chains.register(
        algorandDescriptor,
        algorandCapabilityDefaults,
        algorandCapabilityRestrictions,
    )
    for (const chainId of ['ethereum', 'base'] as const) {
        const chain = evmChainOf(chainId)
        chains.register(
            chain.descriptor,
            evmCapabilityDefaultsOf(chain.row),
            evmCapabilityRestrictionsOf(chain.row),
        )
        if (!addressCodecs.has(chainId)) {
            addressCodecs.register(createEvmAddressCodec(chain))
        }
    }
    return { chains }
}
