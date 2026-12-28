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
    SignatureAlgorithm,
} from '@perawallet/wallet-core-chain-contract'
import type { Decimal } from 'decimal.js'

type AlgorandFamily = DefineChainFamily<{
    networkRef: {
        genesisId: string
        /** Base64, as algod reports it. */
        genesisHash: string
    }
    accountNative: {
        /** Present on a multisig account; Algorand derives the address from it. */
        multisig?: {
            version: number
            threshold: number
            addresses: string[]
        }
        /**
         * Present on a post-quantum account; `publicKey` is base64. Kept on the
         * record because a realm that can't open the keystore (the extension's
         * offscreen document) still has to describe the account's signature.
         */
        pq?: {
            scheme: Extract<SignatureAlgorithm, 'falcon-1024'>
            publicKey: string
        }
    }
    holdingNative: {
        isFrozen: boolean
    }
    assetData: {
        creatorAddress: string
    }
    submissionData: {
        /** A last-valid round of the group; the group can't land after any member's. */
        lastValid: number
    }
    accountState: {
        authAddress?: string
        /** microAlgos. */
        minBalance: Decimal
        status: 'Offline' | 'Online' | 'NotParticipating'
        totalAssetsOptedIn: number
        totalCreatedAssets: number
        totalAppsOptedIn: number
    }
    transactionData: {
        /** Base64. */
        groupId?: string
        rekeyTo?: string
        closeRemainderTo?: string
    }
    paymentData: {
        /** The ARC-26 note the user cannot edit. */
        xnote?: string
    }
    /**
     * Keys are base64 or base64url, padded or not, as the link spells them;
     * rounds and dilution are decimal digits; `fee` is microAlgos.
     */
    actionData: {
        action: 'keyreg'
        sender: string
        keyregType: 'online' | 'offline'
        voteKey?: string
        selectionKey?: string
        stateProofKey?: string
        voteFirst?: string
        voteLast?: string
        voteKeyDilution?: string
        fee?: Decimal
        note?: string
        xnote?: string
    }
}>

declare module '@perawallet/wallet-core-chain-contract' {
    interface ChainFamilyMembers {
        algorand: AlgorandFamily
    }
}
