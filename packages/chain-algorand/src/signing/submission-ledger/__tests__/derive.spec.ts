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
    generateAccount,
    makePaymentTxnWithSuggestedParamsFromObject,
} from 'algosdk'
import { describe, expect, it } from 'vitest'

import { deriveSubmissionAttemptFromBytes } from '../derive'

const { addr, sk } = generateAccount()

const signedPayment = (lastValid: number) => {
    const txn = makePaymentTxnWithSuggestedParamsFromObject({
        sender: addr,
        receiver: addr,
        amount: 0,
        suggestedParams: {
            flatFee: true,
            fee: 1000,
            minFee: 1000,
            firstValid: 1,
            lastValid,
            genesisID: 'testnet-v1.0',
            genesisHash: new Uint8Array(32).fill(1),
        },
    })
    return { txId: txn.txID(), bytes: txn.signTxn(sk) }
}

const UNDECODABLE = new Uint8Array([0xc1, 0x00])

describe('deriveSubmissionAttemptFromBytes', () => {
    it('reads every txid in slot order and the latest round any slot is valid until', () => {
        const first = signedPayment(900)
        const second = signedPayment(500)

        expect(
            deriveSubmissionAttemptFromBytes([first.bytes, second.bytes]),
        ).toEqual({
            txIds: [first.txId, second.txId],
            chainData: { family: 'algorand', lastValid: 900 },
        })
    })

    it('skips a slot it cannot decode and keeps the rest', () => {
        const first = signedPayment(500)
        const last = signedPayment(900)

        expect(
            deriveSubmissionAttemptFromBytes([
                first.bytes,
                UNDECODABLE,
                last.bytes,
            ]),
        ).toEqual({
            txIds: [first.txId, last.txId],
            chainData: { family: 'algorand', lastValid: 900 },
        })
    })

    it('has no txid and no validity window when nothing decodes', () => {
        expect(deriveSubmissionAttemptFromBytes([UNDECODABLE])).toEqual({
            txIds: [],
            chainData: undefined,
        })
    })
})
