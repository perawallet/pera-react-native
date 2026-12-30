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

import { describe } from 'vitest'
import { omitOptional } from '@perawallet/wallet-core-chain-fixture/complete'
import {
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
    fixtureScope,
} from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureSendFlowAdapter } from '@perawallet/wallet-core-chain-fixture/transactions'
import { toAssetInboxQuote, type SendFlowChainAdapter } from '../chain-adapter'
import { sendFlowContractTests } from './adapter-contract'

const scope = fixtureScope('testnet')
const sender = `fx${'a'.repeat(40)}`
const receiver = `fx${'b'.repeat(40)}`
const assetId = FIXTURE_TOKEN_ID
const inboxLeg = {
    scope,
    sender,
    assetId,
    shouldClaimNative: false,
    inboxAddress: null,
    senderMinFee: 1000n,
}
const transfer = { scope, sender, receiver, assetId, amount: 1n }

describe('an adapter with every optional flow', () => {
    sendFlowContractTests(() => fixtureSendFlowAdapter, {
        inboxSend: {
            ...transfer,
            quote: toAssetInboxQuote({ fee: '1000' }),
            senderMinFee: 1000n,
        },
        inboxSendQuote: toAssetInboxQuote({ fee: '1000' }),
        inboxClaim: inboxLeg,
        inboxReject: { ...inboxLeg, assetCreator: receiver },
        transfer: { ...transfer, assetId: FIXTURE_NATIVE_ASSET_ID },
        express: { ...transfer, funding: 100n },
        optIn: { scope, sender, assetId },
        optOut: { scope, optOuts: [{ sender, assetId }] },
        delegation: {
            scope,
            sourceAddress: sender,
            authorityAddress: receiver,
            minFee: 1000n,
        },
    })
})

describe('a transfer-only adapter', () => {
    sendFlowContractTests(
        () =>
            omitOptional<SendFlowChainAdapter>(
                fixtureSendFlowAdapter,
                'express',
                'assetInbox',
                'assetHolding',
                'delegation',
            ),
        { transfer },
    )
})
