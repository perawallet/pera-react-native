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

import type {
    NetworkId,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import { config } from '../main'
import {
    EMPTY_PERA_SERVICES,
    PERA_SERVICES,
    peraServicesByDeployment,
} from '../pera-services'
import type { ScopeConfigRow } from './types'

/** Chain-intrinsic endpoints. Always the real active network — never falls back. */
export type AlgorandChainConfig = {
    algodUrl: string
    indexerUrl: string
    genesisHash: string
    genesisId: string
    explorerUrl: string
    algodToken: string
    indexerToken: string
    dispenserUrl: string
}

const ALGORAND_MAINNET_CHAIN: AlgorandChainConfig = {
    algodUrl: config.mainnetAlgodUrl,
    indexerUrl: config.mainnetIndexerUrl,
    genesisHash: config.mainnetGenesisHash,
    genesisId: 'mainnet-v1.0',
    explorerUrl: config.mainnetExplorerUrl,
    algodToken: config.algodApiKey,
    indexerToken: config.indexerApiKey,
    dispenserUrl: config.mainnetDispenserUrl,
}

const ALGORAND_TESTNET_CHAIN: AlgorandChainConfig = {
    algodUrl: config.testnetAlgodUrl,
    indexerUrl: config.testnetIndexerUrl,
    genesisHash: config.testnetGenesisHash,
    genesisId: 'testnet-v1.0',
    explorerUrl: config.testnetExplorerUrl,
    algodToken: config.algodApiKey,
    indexerToken: config.indexerApiKey,
    dispenserUrl: config.dispenserUrl,
}

const ALGORAND_BETANET_CHAIN: AlgorandChainConfig = {
    algodUrl: config.betanetAlgodUrl,
    indexerUrl: config.betanetIndexerUrl,
    genesisHash: config.betanetGenesisHash,
    genesisId: 'betanet-v1.0',
    explorerUrl: config.betanetExplorerUrl,
    // Deliberately empty, NOT config.algodApiKey/indexerApiKey: betanet's
    // endpoints are public third-party hosts Pera doesn't control and that
    // need no token, so sending Pera's own credential would just leak it.
    // The client factories skip the auth header when the token is empty.
    algodToken: '',
    indexerToken: '',
    dispenserUrl: 'https://lora.algokit.io/betanet/fund/',
}

const ALGORAND_CUSTOM_CHAIN: AlgorandChainConfig = {
    // Deliberately all empty: `custom`'s real values live in the
    // custom-network store, which `config` can't read — it must stay free
    // of store dependencies. The store's owner registers a
    // `CustomNetworkSource`, and `getChainConfig` lays the saved node over
    // this placeholder.
    //
    // explorerUrl and dispenserUrl stay empty for good: an arbitrary node has
    // no known explorer or faucet, and the existing gate already hides the
    // dispenser row on an empty value.
    algodUrl: '',
    indexerUrl: '',
    genesisHash: '',
    genesisId: '',
    explorerUrl: '',
    algodToken: '',
    indexerToken: '',
    dispenserUrl: '',
}

// Betanet and custom pass no deployment: their chain data lives on neither
// Pera deployment, so they carry no services.
const algorandScopeConfig = (
    networkId: NetworkId,
    chain: AlgorandChainConfig,
    deployment: WalletMode | undefined,
): ScopeConfigRow<'algorand', AlgorandChainConfig> => ({
    scope: { chainId: 'algorand', networkId },
    deployment,
    chain,
    peraServices:
        deployment === undefined
            ? EMPTY_PERA_SERVICES
            : peraServicesByDeployment[deployment],
    services: new Set(deployment === undefined ? [] : PERA_SERVICES),
    acceptsCustomNode: true,
})

export const ALGORAND_SCOPE_CONFIGS: readonly ScopeConfigRow<
    'algorand',
    AlgorandChainConfig
>[] = [
    algorandScopeConfig('mainnet', ALGORAND_MAINNET_CHAIN, 'live'),
    algorandScopeConfig('testnet', ALGORAND_TESTNET_CHAIN, 'developer'),
    algorandScopeConfig('betanet', ALGORAND_BETANET_CHAIN, undefined),
    algorandScopeConfig('custom', ALGORAND_CUSTOM_CHAIN, undefined),
]
