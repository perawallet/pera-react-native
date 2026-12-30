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
    isNativeAsset,
    type ChainDescriptor,
    type ChainNetwork,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import { getExplorerUrl } from '@perawallet/wallet-core-config'
import type { Optional } from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import { ALGORAND_HD_PATH } from '../hd-path'
import {
    ALGORAND_ED25519_SCHEME,
    ALGORAND_POST_QUANTUM_SCHEME,
} from '../signing-schemes'

/** UTF-8 bytes an Algorand transaction note may hold. */
export const MAX_TX_NOTE_BYTES = 1024

// `custom` is left out: a custom node is user data with no genesis until probed.
// CAIP-2 references are the URL-safe first 32 characters of the genesis hash.
const networks: readonly ChainNetwork[] = [
    {
        id: 'mainnet',
        tier: 'mainnet',
        displayName: 'MainNet',
        isDefaultForTier: true,
        caip2: 'algorand:wGHE2Pwdvd7S12BL5FaOP20EGYesN73k',
        nativeRef: {
            family: 'algorand',
            genesisId: 'mainnet-v1.0',
            genesisHash: 'wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8=',
        },
        status: 'active',
    },
    {
        id: 'testnet',
        tier: 'testnet',
        displayName: 'TestNet',
        isDefaultForTier: true,
        caip2: 'algorand:SGO1GKSzyE7IEPItTxCByw9x8FmnrCDe',
        nativeRef: {
            family: 'algorand',
            genesisId: 'testnet-v1.0',
            genesisHash: 'SGO1GKSzyE7IEPItTxCByw9x8FmnrCDexi9/cOUJOiI=',
        },
        status: 'active',
    },
    {
        id: 'betanet',
        tier: 'testnet',
        displayName: 'BetaNet',
        isDefaultForTier: false,
        caip2: 'algorand:mFgazF-2uRS1tMiL9dsj01hJGySEmPN2',
        nativeRef: {
            family: 'algorand',
            genesisId: 'betanet-v1.0',
            genesisHash: 'mFgazF+2uRS1tMiL9dsj01hJGySEmPN28B/TjjvpVW0=',
        },
        status: 'active',
    },
]

const explorerLink =
    (path: string) =>
    (networkId: NetworkId, id: string): Optional<string> => {
        if (!networks.some(network => network.id === networkId)) {
            return undefined
        }
        const explorerUrl = getExplorerUrl({
            chainId: ALGORAND_CHAIN_ID,
            networkId,
        })
        return explorerUrl ? `${explorerUrl}/${path}/${id}` : undefined
    }

export const algorandApplicationExplorerUrl = explorerLink('application')

export const algorandDescriptor: ChainDescriptor = {
    id: ALGORAND_CHAIN_ID,
    family: 'algorand',
    displayName: 'Algorand',
    networks,
    nativeAsset: {
        ref: { chainId: ALGORAND_CHAIN_ID, assetId: '0' },
        symbol: 'ALGO',
        name: 'Algo',
        decimals: 6,
    },
    signing: {
        schemes: [ALGORAND_ED25519_SCHEME, ALGORAND_POST_QUANTUM_SCHEME],
        hdPaths: [ALGORAND_HD_PATH],
        rawKeySchemes: [ALGORAND_ED25519_SCHEME],
        standaloneSecret: 'mnemonic',
    },
    protocol: {
        canChooseFeePreset: false,
        signsMaxFee: false,
        hasAccountNonce: false,
        supportsReplacement: false,
        supportsNativeMultisig: true,
        supportsRekey: true,
        hasTokenApproval: false,
        requiresAssetOptIn: true,
        confirmsOnSubmit: false,
        maxNoteBytes: MAX_TX_NOTE_BYTES,
    },
    explorer: {
        name: 'Pera Explorer',
        accountUrl: explorerLink('address'),
        transactionUrl: explorerLink('tx'),
        assetUrl: explorerLink('asset'),
        collectibleUrl: explorerLink('asset'),
    },
    finality: { kind: 'instant' },
    uriSchemes: ['algorand'],
    enabledByDefault: true,
}

// Indexer, AlgoKit and Pera API ids arrive as strings, numbers or bigints; a
// raw `=== '0'` would miss `0n`.
export const isAlgorandNativeAssetId = (
    assetId: string | number | bigint | null | undefined,
): boolean =>
    assetId != null &&
    isNativeAsset(
        { chainId: ALGORAND_CHAIN_ID, assetId: String(assetId) },
        algorandDescriptor,
    )

// A subpath free of the adapter graph, so a consumer's tests can read the
// descriptor without resolving the native modules the adapters pull in.
export { ALGORAND_CHAIN_ID }
export {
    getAlgorandChainConfig,
    type AlgorandChainConfig,
} from '../chain-config'
export {
    algorandCapabilityDefaults,
    algorandCapabilityRestrictions,
} from '../capability-defaults'
