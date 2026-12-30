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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    getChainConfig,
    UnconfiguredScopeError,
} from '@perawallet/wallet-core-config'
import { ALGORAND_CHAIN_ID } from './chain-id'

export interface AlgorandChainConfig {
    algodUrl: string
    indexerUrl: string
    genesisHash: string
    genesisId: string
    explorerUrl: string
    algodToken: string
    indexerToken: string
    dispenserUrl: string
}

/** Throws `UnconfiguredScopeError` for another chain's scope. */
export const getAlgorandChainConfig = (
    scope: ChainScope,
): AlgorandChainConfig => {
    if (scope.chainId !== ALGORAND_CHAIN_ID) {
        throw new UnconfiguredScopeError(scope)
    }
    const { endpoints, explorerUrl, dispenserUrl, params } =
        getChainConfig(scope)
    return {
        algodUrl: endpoints.algod?.[0] ?? '',
        indexerUrl: endpoints.indexer?.[0] ?? '',
        genesisHash: params.genesisHash ?? '',
        genesisId: params.genesisId ?? '',
        explorerUrl,
        algodToken: params.algodToken ?? '',
        indexerToken: params.indexerToken ?? '',
        dispenserUrl,
    }
}
