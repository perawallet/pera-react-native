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
    ChainFamily,
    ChainHoldingNative,
    ChainPaymentData,
    ChainSubmissionData,
    ChainTransactionData,
    NativeNetworkRef,
} from '@perawallet/wallet-core-chain-contract'
import '../index'

type Solana<U> = Extract<U, { family: 'solana' }>

describe("Solana's per-family members", () => {
    it('names a network by its genesis hash', () => {
        expectTypeOf<Solana<NativeNetworkRef>>().toEqualTypeOf<{
            family: 'solana'
            genesisHash: string
        }>()
    })

    it('has its account, holding, asset and submission records', () => {
        expectTypeOf<Solana<ChainAccountNative>>().toEqualTypeOf<{
            family: 'solana'
        }>()
        expectTypeOf<Solana<ChainHoldingNative>>().toEqualTypeOf<{
            family: 'solana'
            isFrozen: boolean
        }>()
        expectTypeOf<Solana<ChainAssetData>>().toEqualTypeOf<{
            family: 'solana'
            tokenProgram: 'spl-token' | 'token-2022'
        }>()
        expectTypeOf<Solana<ChainSubmissionData>>().toEqualTypeOf<{
            family: 'solana'
            lastValidBlockHeight: number
        }>()
    })

    it('has its account state', () => {
        expectTypeOf<Solana<AccountChainState>>().toEqualTypeOf<{
            family: 'solana'
            tokenAccountRent: Decimal
        }>()
    })

    it('has its transaction and payment data, and no link action', () => {
        expectTypeOf<Solana<ChainTransactionData>>().toEqualTypeOf<{
            family: 'solana'
        }>()
        expectTypeOf<Solana<ChainPaymentData>>().toEqualTypeOf<{
            family: 'solana'
            references: readonly string[]
        }>()
        expectTypeOf<Solana<ChainActionData>>().toEqualTypeOf<never>()
    })

    it("doesn't make Solana a chain family of the app", () => {
        expectTypeOf<'solana'>().not.toExtend<ChainFamily>()
    })
})
