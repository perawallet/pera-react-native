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
    i18nKey,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import { fixtureCodec } from '@perawallet/wallet-core-chain-contract/testing'
import {
    FIXTURE_CHAIN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureCapabilityDefaults } from '@perawallet/wallet-core-chain-fixture/capability-defaults'
import { fixtureDescriptor } from '@perawallet/wallet-core-chain-fixture/descriptor'
import { fixtureReviewerAdapter } from '@perawallet/wallet-core-chain-fixture/signing'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { SignableGroup } from '../pipeline/types'
import { reviewerContractTests } from './reviewer-contract'

const scope = fixtureScope('testnet')
const WALLET = `fx${'a'.repeat(40)}`
const STRANGER = `fx${'b'.repeat(40)}`
const RECIPIENT = `fx${'c'.repeat(40)}`

// The bridged reviewer reads the chain's capabilities.
getProvider().chains.register(fixtureDescriptor, fixtureCapabilityDefaults)

const transaction = (
    signer: string,
    body: string,
    networkId = scope.networkId,
): UnsignedTransaction => ({
    scope: { ...scope, networkId },
    payload: { signer, body },
    summary: {
        kind: 'transfer',
        title: { key: i18nKey('fixture.transfer') },
        direction: 'out',
        icon: 'send',
    },
    chainData: { family: 'fixture' },
})

const groupOf = (
    signerAddress: string,
    transactions: UnsignedTransaction[],
): SignableGroup => ({
    signerAddress,
    source: { type: 'local' },
    data: { type: 'transactions', transactions, chainData: {} },
    originalIndices: transactions.map((_, index) => index),
})

reviewerContractTests(() => fixtureReviewerAdapter, {
    context: {
        scope,
        accounts: [
            {
                id: 'fixture',
                name: 'fixture',
                custody: { kind: 'watch' },
                chains: { [FIXTURE_CHAIN_ID]: { address: WALLET } },
            },
        ],
    },
    plainGroup: groupOf(WALLET, [transaction(WALLET, `to:${RECIPIENT}`)]),
    riskyGroup: groupOf(WALLET, [transaction(WALLET, 'call:approve')]),
    foreignGroup: groupOf(STRANGER, [transaction(STRANGER, 'call:approve')]),
    opaqueGroup: groupOf(WALLET, [transaction(WALLET, 'call:approve')]),
    opaqueAutoApproves: false,
    wrongNetworkGroup: groupOf(WALLET, [
        transaction(WALLET, `to:${RECIPIENT}`, 'mainnet'),
    ]),
    messageGroup: {
        signerAddress: WALLET,
        source: { type: 'local' },
        data: { type: 'arbitrary-data', data: [] },
    } as unknown as SignableGroup,
    isValidAddress: address => fixtureCodec.isValid(address),
})
