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

import type { Decimal } from 'decimal.js'
import { describe, expectTypeOf, it } from 'vitest'
import type {
    AccountChainState,
    ChainAccountNative,
    ChainActionData,
    ChainAssetData,
    ChainHoldingNative,
    ChainPaymentData,
    ChainSubmissionData,
    ChainTransactionData,
    NativeNetworkRef,
} from '@perawallet/wallet-core-chain-contract'
import '../index'

type Algorand<U> = Extract<U, { family: 'algorand' }>

describe("Algorand's per-family members", () => {
    it('names a network by its genesis', () => {
        expectTypeOf<Algorand<NativeNetworkRef>>().toEqualTypeOf<{
            family: 'algorand'
            genesisId: string
            genesisHash: string
        }>()
    })

    it('adds to the account, holding, asset and submission records', () => {
        expectTypeOf<Algorand<ChainAccountNative>>().toEqualTypeOf<{
            family: 'algorand'
            multisig?: {
                version: number
                threshold: number
                addresses: string[]
            }
            pq?: { scheme: 'falcon-1024'; publicKey: string }
        }>()
        expectTypeOf<Algorand<ChainHoldingNative>>().toEqualTypeOf<{
            family: 'algorand'
            isFrozen: boolean
        }>()
        expectTypeOf<Algorand<ChainAssetData>>().toEqualTypeOf<{
            family: 'algorand'
            creatorAddress: string
        }>()
        expectTypeOf<Algorand<ChainSubmissionData>>().toEqualTypeOf<{
            family: 'algorand'
            lastValid: number
        }>()
    })

    it('keeps its account state', () => {
        expectTypeOf<Algorand<AccountChainState>>().toEqualTypeOf<{
            family: 'algorand'
            authAddress?: string
            minBalance: Decimal
            status: 'Offline' | 'Online' | 'NotParticipating'
            totalAssetsOptedIn: number
            totalCreatedAssets: number
            totalAppsOptedIn: number
        }>()
    })

    it('keeps its transaction and payment data', () => {
        expectTypeOf<Algorand<ChainTransactionData>>().toEqualTypeOf<{
            family: 'algorand'
            groupId?: string
            rekeyTo?: string
            closeRemainderTo?: string
        }>()
        expectTypeOf<Algorand<ChainPaymentData>>().toEqualTypeOf<{
            family: 'algorand'
            xnote?: string
        }>()
    })

    it('keeps keyreg as its link action', () => {
        expectTypeOf<Algorand<ChainActionData>>().toEqualTypeOf<{
            family: 'algorand'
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
        }>()
    })
})
