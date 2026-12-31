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
    CHAIN_ADAPTER_NAMES,
    type ChainContext,
} from '@perawallet/wallet-core-chain-contract'
import {
    chainModuleContractViolations,
    descriptorContractViolations,
} from '@perawallet/wallet-core-chain-contract/testing'
import { chainModule, SKELETON_CHAIN_ID } from '../skeleton'
import { skeletonScope } from '../skeleton/chain'

const NETWORK_IDS = ['mainnet', 'testnet']
const EXPLORER_BUILDERS = [
    'accountUrl',
    'transactionUrl',
    'assetUrl',
    'collectibleUrl',
]

const makeContext = (): ChainContext => ({
    getScope: () => skeletonScope(),
    getEndpoints: () => ({}),
    getPeraBackend: () => ({ baseUrl: '', services: new Set() }),
    timeouts: { readMs: 10_000, submitMs: 30_000 },
    kms: {} as ChainContext['kms'],
})

// What a package from `pnpm chain:new` starts out failing: its to-do list.
describe('the chain skeleton', () => {
    it('breaks the module contract once per adapter and nowhere else', () => {
        const violations = chainModuleContractViolations(chainModule, {
            registries: {},
            without: [],
            makeContext,
        })

        expect(violations).toEqual(
            CHAIN_ADAPTER_NAMES.map(
                name =>
                    `chain "${SKELETON_CHAIN_ID}" has no "${name}" adapter: register one or list it in without`,
            ),
        )
    })

    it('breaks the descriptor contract on CAIP-2 ids and explorer URLs only', () => {
        const violations = descriptorContractViolations(
            chainModule.descriptor,
            chainModule.capabilityDefaults,
        )

        expect(violations).toEqual([
            ...NETWORK_IDS.map(id => `network "${id}" has no CAIP-2 id`),
            ...EXPLORER_BUILDERS.flatMap(builder =>
                NETWORK_IDS.map(
                    id =>
                        `explorer.${builder} returned no URL for network "${id}"`,
                ),
            ),
        ])
    })
})
