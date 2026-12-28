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
    DefineChainFamily,
    NoFamilyData,
} from '@perawallet/wallet-core-chain-contract'
import type { Decimal } from 'decimal.js'

type EvmFamily = DefineChainFamily<{
    networkRef: {
        /** EIP-155 chain id. */
        eip155ChainId: number
    }
    accountNative: NoFamilyData
    holdingNative: NoFamilyData
    assetData: NoFamilyData
    /** Empty because EVM's reconciler settles by nonce and receipt. */
    submissionData: NoFamilyData
    accountState: {
        /** Transaction count; `pending` includes transactions still in the mempool. */
        nonce: { latest: number; pending: number }
        /** Newest block a received-token history scan has read up to; absent until a scan finishes. */
        tokenScanBlock?: number
        /** Whether a sync ever read every listed token, or its network offers no list to read. Absent: tokens may be held that were never seen. */
        tokenList?: 'read' | 'unavailable'
    }
    transactionData: {
        /** Set on a history record that moves a single NFT; its contract and token id are in the asset id. */
        nft?: {
            standard: 'erc721' | 'erc1155'
            collectionName?: string
        }
        /**
         * What the history says of the transaction's gas, each part only when the
         * backend gives it. `gasLimit` and `gasUsed` are gas units; `gasPrice` is
         * wei per gas, the effective price paid.
         */
        gas?: {
            nonce?: number
            gasLimit?: bigint
            gasUsed?: bigint
            gasPrice?: Decimal
        }
    }
    paymentData: never
    actionData: never
}>

declare module '@perawallet/wallet-core-chain-contract' {
    interface ChainFamilyMembers {
        evm: EvmFamily
    }
}
