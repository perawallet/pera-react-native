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

import type { DefineChainFamily } from '@perawallet/wallet-core-chain-contract'

// Every slot holds something, so shared code that drops family data shows up.
type FixtureFamily = DefineChainFamily<{
    networkRef: {
        genesisId: string
    }
    accountNative: {
        label?: string
        multisig?: {
            version: number
            threshold: number
            addresses: string[]
        }
    }
    holdingNative: {
        isFrozen: boolean
    }
    assetData: {
        issuer: string
    }
    submissionData: {
        /** Unix ms. */
        expiresAt: number
    }
    accountState: {
        authAddress?: string
        heldTokenCount: number
    }
    transactionData: {
        memo?: string
    }
    paymentData: {
        reference: string
    }
    actionData: {
        action: 'stake'
        sender: string
        validator: string
    }
}>

declare module '@perawallet/wallet-core-chain-contract' {
    interface ChainFamilyMembers {
        fixture: FixtureFamily
    }
}
