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
    TransactionNative,
} from '../domain'
import type { DefineChainFamily, NoFamilyData } from '../family'
import type { ChainFamily, NativeNetworkRef } from '../identity'

type FixtureFamily = DefineChainFamily<{
    networkRef: { magic: number }
    accountNative: { label?: string }
    holdingNative: NoFamilyData
    assetData: { issuer: string }
    submissionData: { expiry: number }
    accountState: { authAddress?: string; sequence: number }
    transactionData: { memo?: string }
    paymentData: never
    actionData:
        | { action: 'stake'; sender: string; validator: string }
        | { action: 'unstake'; sender: string }
}>

declare module '../family' {
    interface ChainFamilyMembers {
        fixture: FixtureFamily
    }
}

type Fixture<U> = Extract<U, { family: 'fixture' }>

describe('a family declared through ChainFamilyMembers', () => {
    it('shows up in every union with its own members', () => {
        expectTypeOf<Fixture<NativeNetworkRef>>().toEqualTypeOf<{
            family: 'fixture'
            magic: number
        }>()
        expectTypeOf<Fixture<ChainAccountNative>>().toEqualTypeOf<{
            family: 'fixture'
            label?: string
        }>()
        expectTypeOf<Fixture<ChainHoldingNative>>().toEqualTypeOf<{
            family: 'fixture'
        }>()
        expectTypeOf<Fixture<ChainAssetData>>().toEqualTypeOf<{
            family: 'fixture'
            issuer: string
        }>()
        expectTypeOf<Fixture<ChainSubmissionData>>().toEqualTypeOf<{
            family: 'fixture'
            expiry: number
        }>()
        expectTypeOf<Fixture<AccountChainState>>().toEqualTypeOf<{
            family: 'fixture'
            authAddress?: string
            sequence: number
        }>()
        expectTypeOf<Fixture<ChainTransactionData>>().toEqualTypeOf<{
            family: 'fixture'
            memo?: string
        }>()
        expectTypeOf<Fixture<ChainActionData>>().toEqualTypeOf<
            | {
                  family: 'fixture'
                  action: 'stake'
                  sender: string
                  validator: string
              }
            | { family: 'fixture'; action: 'unstake'; sender: string }
        >()
    })

    it('is absent from a union it marks never', () => {
        expectTypeOf<Fixture<ChainPaymentData>>().toEqualTypeOf<never>()
    })

    it('sits beside every chain family', () => {
        expectTypeOf<AccountChainState['family']>().toEqualTypeOf<
            ChainFamily | 'fixture'
        >()
        expectTypeOf<TransactionNative['family']>().toEqualTypeOf<
            ChainFamily | 'fixture'
        >()
    })

    it('narrows on family and then on action', () => {
        const narrow = (data: ChainActionData) => {
            if (data.family === 'fixture' && data.action === 'stake') {
                expectTypeOf(data.validator).toEqualTypeOf<string>()
            }
        }
        expectTypeOf(narrow).toBeFunction()
    })
})

describe('a family with no entry in the program', () => {
    it("shows only the slot's shared fields", () => {
        const narrow = (ref: NativeNetworkRef) => {
            if (ref.family === 'algorand') {
                // @ts-expect-error genesisId is Algorand's own field
                expectTypeOf(ref.genesisId).toBeString()
            }
        }
        expectTypeOf(narrow).toBeFunction()
        expectTypeOf<
            Extract<AccountChainState, { family: 'algorand' }>
        >().toEqualTypeOf<{ family: 'algorand'; authAddress?: string }>()
        expectTypeOf<
            Extract<ChainActionData, { family: 'evm' }>
        >().toEqualTypeOf<{
            family: 'evm'
            action: string
            sender: string
        }>()
    })
})

describe('DefineChainFamily', () => {
    it('rejects a missing slot', () => {
        type Missing = Omit<FixtureFamily, 'actionData'>

        // @ts-expect-error actionData is missing
        expectTypeOf<DefineChainFamily<Missing>>().toBeObject()
    })

    it('rejects an unknown slot', () => {
        type Unknown = FixtureFamily & { historyData: NoFamilyData }

        // @ts-expect-error historyData isn't a slot
        expectTypeOf<DefineChainFamily<Unknown>>().toBeObject()
    })

    it("rejects an action without the slot's shared fields", () => {
        type NoSender = Omit<FixtureFamily, 'actionData'> & {
            actionData: { action: 'stake' }
        }

        // @ts-expect-error actionData needs sender
        expectTypeOf<DefineChainFamily<NoSender>>().toBeObject()
    })
})
