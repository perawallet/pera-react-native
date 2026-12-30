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
import type {
    ChainDescriptor,
    ChainExplorer,
    ChainFamily,
    ChainNetwork,
    ChainProtocolFacts,
    ChainSigning,
    NativeAssetInfo,
} from '@perawallet/wallet-core-chain-contract'
import {
    TEST_SIGNING_SCHEMES,
    testHdPath,
} from '@perawallet/wallet-core-chain-contract/testing'
import { FIXTURE_CHAIN_ID, FIXTURE_NATIVE_ASSET_ID } from './chain'
import type { Complete } from './complete'
import './family'

const explorerUrl = (networkId: string, path: string): Optional<string> =>
    networkId === 'custom'
        ? undefined
        : `https://${networkId}.explorer.fixturehex.test/${path}`

export const fixtureDescriptor: Complete<ChainDescriptor> = {
    id: FIXTURE_CHAIN_ID,
    family: 'fixture' as ChainFamily,
    displayName: 'Fixture',
    networks: [
        {
            id: 'mainnet',
            tier: 'mainnet',
            displayName: 'Fixture MainNet',
            isDefaultForTier: true,
            caip2: 'fixturehex:main',
            nativeRef: { family: 'fixture', genesisId: 'fixturehex-main' },
            status: 'active',
        } satisfies Complete<ChainNetwork>,
        {
            id: 'testnet',
            tier: 'testnet',
            displayName: 'Fixture TestNet',
            isDefaultForTier: true,
            caip2: 'fixturehex:test',
            nativeRef: { family: 'fixture', genesisId: 'fixturehex-test' },
            status: 'active',
        } satisfies Complete<ChainNetwork>,
    ],
    nativeAsset: {
        ref: { chainId: FIXTURE_CHAIN_ID, assetId: FIXTURE_NATIVE_ASSET_ID },
        symbol: 'FXH',
        name: 'Fixture Coin',
        decimals: 6,
    } satisfies Complete<NativeAssetInfo>,
    signing: {
        schemes: [TEST_SIGNING_SCHEMES.ed25519],
        hdPaths: [testHdPath()],
        rawKeySchemes: [TEST_SIGNING_SCHEMES.ed25519],
        standaloneSecret: 'mnemonic',
    } satisfies Complete<ChainSigning>,
    protocol: {
        canChooseFeePreset: true,
        signsMaxFee: true,
        hasL1DataFee: false,
        hasAccountNonce: true,
        supportsReplacement: true,
        supportsNativeMultisig: true,
        supportsRekey: true,
        hasTokenApproval: true,
        requiresAssetOptIn: true,
        confirmsOnSubmit: false,
        maxNoteBytes: 64,
    } satisfies Complete<ChainProtocolFacts>,
    explorer: {
        name: 'Fixture Explorer',
        homeUrl: networkId => explorerUrl(networkId, ''),
        accountUrl: (networkId, address) =>
            explorerUrl(networkId, `account/${address}`),
        transactionUrl: (networkId, txId) =>
            explorerUrl(networkId, `tx/${txId}`),
        assetUrl: (networkId, assetId) =>
            explorerUrl(networkId, `asset/${assetId}`),
        collectibleUrl: (networkId, assetId) =>
            explorerUrl(networkId, `collectible/${assetId}`),
    } satisfies Complete<ChainExplorer>,
    finality: { kind: 'confirmations', recommended: 2 },
    uriSchemes: ['fixturehex'],
    enabledByDefault: true,
}
