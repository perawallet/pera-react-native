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

import { afterAll, beforeAll, vi } from 'vitest'
import { fixtureScope } from '@perawallet/wallet-core-chain-fixture/chain'
import { fixtureBroadcasterAdapter } from '@perawallet/wallet-core-chain-fixture/signing'
import { broadcasterContractTests } from './broadcaster-contract'

// Null when the node gives no answer at all.
const node: { submitStatus: number | null; isConfirmed: boolean } = {
    submitStatus: 200,
    isConfirmed: false,
}

beforeAll(() =>
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
        if (init?.method !== 'POST') {
            return Response.json({ isConfirmed: node.isConfirmed })
        }
        if (node.submitStatus === null) throw new TypeError('no answer')
        return Response.json({ ids: [] }, { status: node.submitStatus })
    }),
)
afterAll(() => vi.unstubAllGlobals())

const answerSubmitsWith = (status: number | null) => () => {
    node.submitStatus = status
}

broadcasterContractTests(() => fixtureBroadcasterAdapter, {
    scope: fixtureScope('testnet'),
    signedTransactions: [new Uint8Array([0xfe, 0x01])],
    txIds: ['fe01'],
    arrangeAccepted: answerSubmitsWith(200),
    arrangeAlreadyKnown: answerSubmitsWith(409),
    arrangeRejected: answerSubmitsWith(400),
    arrangeUnreachable: answerSubmitsWith(null),
    arrangeConfirmed: () => {
        node.isConfirmed = true
    },
    arrangeNeverConfirmed: () => {
        node.isConfirmed = false
    },
    replacement: {
        signedTransactions: [new Uint8Array([0xfe, 0x02])],
        txIds: ['fe02'],
        arrangeUnderpriced: answerSubmitsWith(400),
        arrangeOriginalLanded: answerSubmitsWith(400),
    },
})
