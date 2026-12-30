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

import type { Optional } from '@perawallet/wallet-core-shared'
import {
    withEndpointOverrides,
    type CustomNodeAdapter,
    type EndpointOverrides,
    type NodeEndpointAdapter,
} from '@perawallet/wallet-core-chain-shared'
import type { ChainEndpoints } from '@perawallet/wallet-core-chain-contract'
import { FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import { FIXTURE_NODE_URL, requestFixtureGenesis } from '../node-client'

export const fixtureEndpoints: ChainEndpoints = {
    mainnet: [FIXTURE_NODE_URL],
    testnet: [FIXTURE_NODE_URL],
}

let endpointOverrides: Optional<EndpointOverrides>
let savedNode: Optional<Parameters<CustomNodeAdapter['save']>[0]>

export const setFixtureEndpointOverrides = (
    overrides: Optional<EndpointOverrides>,
): void => {
    endpointOverrides = overrides
}

export const fixtureNodeEndpointAdapter: Complete<NodeEndpointAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    endpointUrl: networkId =>
        withEndpointOverrides(fixtureEndpoints, endpointOverrides)[
            networkId
        ]?.[0],
    checkOverride: async (networkId, url) => {
        const network = fixtureDescriptor.networks.find(
            ({ id }) => id === networkId,
        )
        try {
            const { genesisId } = await requestFixtureGenesis(url)
            const expected =
                network?.nativeRef.family === 'fixture'
                    ? network.nativeRef.genesisId
                    : undefined
            return genesisId === expected ? 'matches' : 'wrong-network'
        } catch {
            return 'unreachable'
        }
    },
}

export const fixtureCustomNodeAdapter: Complete<CustomNodeAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    read: () => savedNode,
    save: config => {
        savedNode = config
    },
    fetchGenesis: requestFixtureGenesis,
}
