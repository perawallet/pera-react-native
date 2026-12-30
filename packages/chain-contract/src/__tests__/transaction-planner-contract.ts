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
import type { TransactionPlanner } from '../contracts/transaction-planner'
import {
    isSameSigningScheme,
    type Signature,
    type SignedTransaction,
    type SigningRequest,
    type UnsignedTransaction,
} from '../models/domain'
import type { ChainId } from '../models/identity'
import { TEST_SIGNING_SCHEMES } from './signing-schemes'

export interface TransactionPlannerContractFixtures {
    /** A transaction the chain plans and assembles. */
    transaction: UnsignedTransaction
    /** A transaction that differs from `transaction` in what it does. */
    otherTransaction: UnsignedTransaction
    /** `transaction` with a payload the chain can't read. */
    malformedTransaction: UnsignedTransaction
    /** Signs one planned request as the signer's key would. */
    sign: (request: SigningRequest) => Promise<Uint8Array>
    /** An address that signs nothing in `transaction`. */
    stranger: string
    /** Set by a chain whose transactions several parties sign. */
    partialSigning?: PartialSigningFixtures
}

export interface PartialSigningFixtures {
    /** Takes three signatures and carries none. */
    transaction: UnsignedTransaction
    /** `transaction` as its next signer gets it, with the signatures in `signed`. */
    receive: (signed: SignedTransaction) => UnsignedTransaction
    /** Each slot's signature in slot order, null where it's empty. */
    signaturesIn: (signed: SignedTransaction) => (Uint8Array | null)[]
}

/** Every chain package runs this against its own planner. */
export const transactionPlannerContractTests = (
    makePlanner: () => TransactionPlanner,
    fixtures: TransactionPlannerContractFixtures,
): void => {
    const { transaction } = fixtures

    // Whether the planner answers now or later, a refusal is a rejection.
    const assemble = async (
        planner: TransactionPlanner,
        signatures: Signature[],
    ) => planner.assemble(transaction, signatures)

    const signAll = (requests: SigningRequest[]): Promise<Signature[]> =>
        Promise.all(
            requests.map(async request => ({
                requestIndex: request.requestIndex,
                signer: request.signer,
                scheme: request.scheme,
                bytes: await fixtures.sign(request),
            })),
        )

    describe(`transaction planner contract: ${makePlanner().chainId}`, () => {
        it('plans each signature once, numbered from 0', () => {
            const requests = makePlanner().plan(transaction)

            expect(requests.map(r => r.requestIndex)).toEqual(
                requests.map((_, i) => i),
            )
            expect(requests.length).toBeGreaterThan(0)
            expect(requests.filter(r => r.payload.length === 0)).toEqual([])
        })

        it('gives every request the bytes a device signs, as its own copy', () => {
            const requests = makePlanner().plan(transaction)

            for (const request of requests) {
                expect(request.devicePayload?.length).toBeGreaterThan(0)
                expect(request.devicePayload?.buffer).not.toBe(
                    request.payload.buffer,
                )
            }
        })

        it('plans different bytes for a different transaction', () => {
            const planner = makePlanner()
            const payloads = (tx: UnsignedTransaction) =>
                planner.plan(tx).map(r => r.payload)

            expect(payloads(fixtures.otherTransaction)).not.toEqual(
                payloads(transaction),
            )
        })

        it('plans the same requests for the same transaction', () => {
            const planner = makePlanner()

            expect(planner.plan(transaction)).toEqual(planner.plan(transaction))
        })

        it("refuses another chain's transaction", () => {
            const planner = makePlanner()
            const otherChain: ChainId =
                planner.chainId === 'algorand' ? 'ethereum' : 'algorand'

            expect(() =>
                planner.plan({
                    ...transaction,
                    scope: { ...transaction.scope, chainId: otherChain },
                }),
            ).toThrow()
        })

        it("refuses a payload it can't read", () => {
            expect(() =>
                makePlanner().plan(fixtures.malformedTransaction),
            ).toThrow()
        })

        it('assembles the planned signatures into a transaction of the same scope', async () => {
            const planner = makePlanner()
            const signatures = await signAll(planner.plan(transaction))

            const signed = await assemble(planner, signatures)

            expect(signed.scope).toEqual(transaction.scope)
            expect(signed.id).not.toBe('')
            expect(signed.bytes.length).toBeGreaterThan(0)
            expect(signed.isPartiallySigned).toBeUndefined()
        })

        it('refuses to assemble without signatures', async () => {
            await expect(assemble(makePlanner(), [])).rejects.toThrow()
        })

        it('refuses a signature in another scheme than planned', async () => {
            const planner = makePlanner()
            const [first, ...rest] = await signAll(planner.plan(transaction))
            const otherScheme = isSameSigningScheme(
                first.scheme,
                TEST_SIGNING_SCHEMES.secp256k1,
            )
                ? TEST_SIGNING_SCHEMES.ed25519
                : TEST_SIGNING_SCHEMES.secp256k1

            await expect(
                assemble(planner, [{ ...first, scheme: otherScheme }, ...rest]),
            ).rejects.toThrow()
        })

        it('refuses a signature from anyone but its planned signer', async () => {
            const planner = makePlanner()
            const [first, ...rest] = await signAll(planner.plan(transaction))

            await expect(
                assemble(planner, [
                    { ...first, signer: fixtures.stranger },
                    ...rest,
                ]),
            ).rejects.toThrow()
        })

        describe.runIf(fixtures.partialSigning)('partial signing', () => {
            const partial = () => fixtures.partialSigning!

            const signNext = async (transaction: UnsignedTransaction) => {
                const planner = makePlanner()
                const [next] = await signAll(planner.plan(transaction))
                return planner.assemble(transaction, [next])
            }

            it('fills the one slot it has a signature for and marks the result', async () => {
                const signed = await signNext(partial().transaction)

                expect(partial().signaturesIn(signed)).toEqual([
                    expect.any(Uint8Array),
                    null,
                    null,
                ])
                expect(signed.isPartiallySigned).toBe(true)
            })

            it('fills a later slot while an earlier one stays empty', async () => {
                const planner = makePlanner()
                const [, later] = await signAll(
                    planner.plan(partial().transaction),
                )

                const signed = await planner.assemble(partial().transaction, [
                    later,
                ])

                expect(partial().signaturesIn(signed)).toEqual([
                    null,
                    expect.any(Uint8Array),
                    null,
                ])
                expect(signed.isPartiallySigned).toBe(true)
            })

            it('plans only the slots a received transaction still misses, numbered from 0', async () => {
                const planner = makePlanner()
                const planned = planner.plan(partial().transaction)
                const received = partial().receive(
                    await signNext(partial().transaction),
                )

                const missing = planner.plan(received)

                expect(missing.map(r => [r.requestIndex, r.signer])).toEqual([
                    [0, planned[1].signer],
                    [1, planned[2].signer],
                ])
            })

            it('adds to the signatures a transaction arrived with, keeping them byte for byte', async () => {
                const first = await signNext(partial().transaction)

                const second = await signNext(partial().receive(first))

                expect(partial().signaturesIn(second)).toEqual([
                    partial().signaturesIn(first)[0],
                    expect.any(Uint8Array),
                    null,
                ])
                expect(second.isPartiallySigned).toBe(true)
            })

            it('completes a transaction signed in parts to the same bytes as signing it at once', async () => {
                const planner = makePlanner()
                const atOnce = await planner.assemble(
                    partial().transaction,
                    await signAll(planner.plan(partial().transaction)),
                )
                const first = await signNext(partial().transaction)
                const second = await signNext(partial().receive(first))

                const last = await signNext(partial().receive(second))

                expect(last.isPartiallySigned).toBeUndefined()
                expect(last.bytes).toEqual(atOnce.bytes)
            })

            it('plans nothing for a fully signed transaction', async () => {
                const planner = makePlanner()
                const signed = await planner.assemble(
                    partial().transaction,
                    await signAll(planner.plan(partial().transaction)),
                )

                expect(planner.plan(partial().receive(signed))).toEqual([])
            })

            it('refuses two signatures for one request', async () => {
                const planner = makePlanner()
                const [first] = await signAll(
                    planner.plan(partial().transaction),
                )

                await expect(
                    (async () =>
                        planner.assemble(partial().transaction, [
                            first,
                            first,
                        ]))(),
                ).rejects.toThrow()
            })

            it('refuses to assemble a received transaction with no signatures', async () => {
                const planner = makePlanner()
                const received = partial().receive(
                    await signNext(partial().transaction),
                )

                await expect(
                    (async () => planner.assemble(received, []))(),
                ).rejects.toThrow()
            })
        })
    })
}
