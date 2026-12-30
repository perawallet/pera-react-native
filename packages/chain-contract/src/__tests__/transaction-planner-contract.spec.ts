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

import { describe, expect, it } from 'vitest'
import { transactionPlannerContractTests } from './transaction-planner-contract'
import {
    FIXTURE_CHAIN_ID,
    fixturePlanner,
    readFixtureSigned,
    type FixturePayload,
} from './fixture-chain'
import type { UnsignedTransaction } from '../models/domain'
import { i18nKey } from '../models/i18n'

const SIGNER = `fx${'ab'.repeat(20)}`
const COSIGNERS = [`fx${'12'.repeat(20)}`, `fx${'34'.repeat(20)}`]

const fixtureTransaction = (payload: unknown): UnsignedTransaction => ({
    scope: { chainId: FIXTURE_CHAIN_ID, networkId: 'mainnet' },
    payload,
    summary: {
        kind: 'transfer',
        title: { key: i18nKey('test') },
        direction: 'out',
        icon: 'send',
    },
    chainData: { family: 'evm' },
})

const cosignedTransaction = fixtureTransaction({
    signer: SIGNER,
    cosigners: COSIGNERS,
    body: 'pay 5',
} satisfies FixturePayload)

transactionPlannerContractTests(() => fixturePlanner, {
    transaction: fixtureTransaction({
        signer: SIGNER,
        body: 'pay 5',
    } satisfies FixturePayload),
    otherTransaction: fixtureTransaction({
        signer: SIGNER,
        body: 'pay 6',
    } satisfies FixturePayload),
    malformedTransaction: fixtureTransaction({ signer: SIGNER }),
    // Mixes in the signer, so no two slots hold the same bytes.
    sign: async request =>
        request.payload.map(
            (byte, i) =>
                byte ^ request.signer.charCodeAt(i % request.signer.length),
        ),
    stranger: `fx${'cd'.repeat(20)}`,
    partialSigning: {
        transaction: cosignedTransaction,
        receive: signed => fixtureTransaction(readFixtureSigned(signed)),
        signaturesIn: signed =>
            readFixtureSigned(signed).signatures.map(
                signature => signature && new Uint8Array(signature),
            ),
    },
})

describe('fixture planner', () => {
    it('gives no id to a transaction its first signer has not signed', async () => {
        const [, cosigner] = fixturePlanner.plan(cosignedTransaction)

        const signed = await fixturePlanner.assemble(cosignedTransaction, [
            { ...cosigner, bytes: new Uint8Array([1]) },
        ])

        expect(signed.id).toBe('')
    })
})
