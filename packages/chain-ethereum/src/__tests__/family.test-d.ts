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

type Evm<U> = Extract<U, { family: 'evm' }>

describe("EVM's per-family members", () => {
    it('names a network by its EIP-155 chain id', () => {
        expectTypeOf<Evm<NativeNetworkRef>>().toEqualTypeOf<{
            family: 'evm'
            eip155ChainId: number
        }>()
    })

    it('adds nothing to the account, holding, asset and submission records', () => {
        expectTypeOf<Evm<ChainAccountNative>>().toEqualTypeOf<{
            family: 'evm'
        }>()
        expectTypeOf<Evm<ChainHoldingNative>>().toEqualTypeOf<{
            family: 'evm'
        }>()
        expectTypeOf<Evm<ChainAssetData>>().toEqualTypeOf<{ family: 'evm' }>()
        expectTypeOf<Evm<ChainSubmissionData>>().toEqualTypeOf<{
            family: 'evm'
        }>()
    })

    it('keeps its account state', () => {
        expectTypeOf<Evm<AccountChainState>>().toEqualTypeOf<{
            family: 'evm'
            nonce: { latest: number; pending: number }
            tokenScanBlock?: number
            tokenList?: 'read' | 'unavailable'
        }>()
    })

    it('keeps its transaction data', () => {
        expectTypeOf<Evm<ChainTransactionData>>().toEqualTypeOf<{
            family: 'evm'
            nft?: {
                standard: 'erc721' | 'erc1155'
                collectionName?: string
            }
            gas?: {
                nonce?: number
                gasLimit?: bigint
                gasUsed?: bigint
                gasPrice?: Decimal
            }
        }>()
    })

    it('has no payment data or link action', () => {
        expectTypeOf<Evm<ChainPaymentData>>().toEqualTypeOf<never>()
        expectTypeOf<Evm<ChainActionData>>().toEqualTypeOf<never>()
    })
})
