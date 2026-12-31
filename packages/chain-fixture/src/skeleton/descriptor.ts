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
    ChainDescriptor,
    ChainFamily,
} from '@perawallet/wallet-core-chain-contract'
import { SKELETON_CHAIN_ID } from './chain'
import './family'

const noExplorerUrl = (): undefined => undefined

// The contract tests don't check the native asset, the signing schemes, the
// protocol flags or finality, so nothing fails while those are still empty.
export const skeletonDescriptor: ChainDescriptor = {
    id: SKELETON_CHAIN_ID,
    family: 'skeleton' as ChainFamily,
    displayName: 'Skeleton',
    networks: [
        {
            id: 'mainnet',
            tier: 'mainnet',
            displayName: 'Skeleton MainNet',
            isDefaultForTier: true,
            nativeRef: { family: 'skeleton' },
            status: 'active',
        },
        {
            id: 'testnet',
            tier: 'testnet',
            displayName: 'Skeleton TestNet',
            isDefaultForTier: true,
            nativeRef: { family: 'skeleton' },
            status: 'active',
        },
    ],
    nativeAsset: {
        ref: { chainId: SKELETON_CHAIN_ID, assetId: '' },
        symbol: '',
        name: '',
        decimals: 0,
    },
    signing: {
        schemes: [],
        hdPaths: [],
        rawKeySchemes: [],
    },
    protocol: {
        canChooseFeePreset: false,
        signsMaxFee: false,
        hasL1DataFee: false,
        hasAccountNonce: false,
        supportsReplacement: false,
        supportsNativeMultisig: false,
        supportsRekey: false,
        hasTokenApproval: false,
        requiresAssetOptIn: false,
        confirmsOnSubmit: false,
    },
    explorer: {
        name: '',
        accountUrl: noExplorerUrl,
        transactionUrl: noExplorerUrl,
        assetUrl: noExplorerUrl,
        collectibleUrl: noExplorerUrl,
    },
    finality: { kind: 'instant' },
    uriSchemes: ['skeleton'],
    enabledByDefault: false,
}
