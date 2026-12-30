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
    EVM_CHAIN_NETWORKS,
    type EvmChainId,
    type NetworkId,
    type NetworkTier,
    type WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { config, scopeConfigKeys } from '../main'
import {
    EMPTY_PERA_SERVICES,
    peraServicesByDeployment,
    type PeraService,
} from '../pera-services'
import type { ScopeConfigRow } from './types'

export type EvmChainConfig = {
    /** JSON-RPC endpoints, main node first; reads go direct to the node, not through the Pera backend. */
    rpcUrls: readonly string[]
}

const DEPLOYMENT_OF_TIER: Record<NetworkTier, WalletMode> = {
    mainnet: 'live',
    testnet: 'developer',
}

const evmScopeConfig = (
    chainId: EvmChainId,
    networkId: NetworkId,
    rpcUrls: readonly string[],
    deployment: WalletMode,
    services: readonly PeraService[],
): ScopeConfigRow<EvmChainId, EvmChainConfig> => ({
    scope: { chainId, networkId },
    // An empty list drops the deployment too: the query client refuses every
    // Pera request for such a scope, including requests that name no service.
    deployment: services.length > 0 ? deployment : undefined,
    chain: rpcUrls.length === 0 ? undefined : { rpcUrls },
    endpoints: rpcUrls.length === 0 ? undefined : rpcUrls,
    peraServices: {
        ...EMPTY_PERA_SERVICES,
        backendUrl:
            services.length > 0
                ? peraServicesByDeployment[deployment].backendUrl
                : '',
    },
    services: new Set(services),
    acceptsCustomNode: false,
})

const EVM_CHAIN_IDS = Object.keys(EVM_CHAIN_NETWORKS) as EvmChainId[]

export const EVM_SCOPE_CONFIGS: readonly ScopeConfigRow<
    EvmChainId,
    EvmChainConfig
>[] = EVM_CHAIN_IDS.flatMap(chainId =>
    EVM_CHAIN_NETWORKS[chainId].networks.map(network => {
        const keys = scopeConfigKeys(chainId, network.id)
        return evmScopeConfig(
            chainId,
            network.id,
            config[keys.rpcUrl],
            DEPLOYMENT_OF_TIER[network.tier],
            config[keys.peraServices],
        )
    }),
)
