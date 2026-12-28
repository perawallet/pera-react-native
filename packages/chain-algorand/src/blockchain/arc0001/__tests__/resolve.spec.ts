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

import { describe, it, expect } from 'vitest'
import {
    Address,
    SignedTransaction,
    Transaction,
    TransactionType,
    encodeMsgpack,
    encodeUnsignedTransaction,
    msgpackRawDecodeAsMap,
    msgpackRawEncode,
} from 'algosdk'
import { encodeTransaction } from '../../utils/transact'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'

import { resolveArc0001SignTxnRequest } from '../resolve'
import { Arc0001Error } from '../errors'
import { Arc0001ErrorCode } from '../types'
import type { Arc0001WalletTransaction } from '@perawallet/wallet-core-chain-contract'

const addrA = new Address(new Uint8Array(32).fill(1))
const addrB = new Address(new Uint8Array(32).fill(2))
const addrC = new Address(new Uint8Array(32).fill(3))

const baseParams = {
    fee: 1000n,
    minFee: 1000n,
    firstValid: 1000n,
    lastValid: 2000n,
    genesisID: 'mainnet-v1.0',
    genesisHash: new Uint8Array(32).fill(0xab),
}

const makePayment = (sender: Address, amount: bigint = 1n): Transaction =>
    new Transaction({
        type: TransactionType.pay,
        sender,
        suggestedParams: baseParams,
        paymentParams: { receiver: addrB, amount },
    })

const signedTxnOf = (tx: Transaction): string =>
    encodeToBase64(
        encodeMsgpack(
            new SignedTransaction({ txn: tx, sig: new Uint8Array(64).fill(7) }),
        ),
    )

const wrap = (
    tx: Transaction,
    extras: Partial<Arc0001WalletTransaction> = {},
): Arc0001WalletTransaction => ({
    txn: encodeToBase64(encodeTransaction(tx)),
    ...extras,
})

// algosdk v3 rejects a zero-address `rekeyTo` at construction, so `new
// Transaction` can't build one. Reproduce the real dApp wire payload by
// injecting a zero `rekey` field into a valid payment's msgpack.
const zeroRekeyTxnBase64 = (): string => {
    const map = msgpackRawDecodeAsMap(
        encodeUnsignedTransaction(makePayment(addrA)),
    ) as Map<string, unknown>
    map.set('rekey', new Uint8Array(32))
    return encodeToBase64(msgpackRawEncode(map))
}

describe('resolveArc0001SignTxnRequest', () => {
    describe('happy path — signers absent', () => {
        it('marks each entry whose sender is signable', () => {
            const result = resolveArc0001SignTxnRequest(
                { transactions: [wrap(makePayment(addrA))] },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.allDecoded).toHaveLength(1)
            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].index).toBe(0)
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrA.toString(),
            })
            expect(result.signerOverrides.size).toBe(0)
        })

        it('skips entries whose sender is not in signableAddresses', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA)),
                        wrap(makePayment(addrC)),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].index).toBe(0)
        })

        it('uses authAddr as the signer when sender is rekeyed', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            authAddr: addrB.toString(),
                        }),
                    ],
                },
                { signableAddresses: new Set([addrB.toString()]) },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrB.toString(),
            })
            expect(result.signerOverrides.get(0)).toBe(addrB.toString())
        })
    })

    describe('signers: []  (do not sign)', () => {
        it('produces a non-signable entry — slot stays null downstream', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), { signers: [] }),
                        wrap(makePayment(addrA)),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.allDecoded).toHaveLength(2)
            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].index).toBe(1)
        })

        it('passes a matching stxn straight through for the dApp to submit', () => {
            const tx = makePayment(addrA)
            const stxn = signedTxnOf(tx)

            const result = resolveArc0001SignTxnRequest(
                { transactions: [wrap(tx, { signers: [], stxn })] },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.toSign).toHaveLength(0)
            expect(result.passthrough).toEqual(new Map([[0, stxn]]))
        })

        it.each([
            ['is not a signed transaction', () => 'AAAA'],
            [
                'signs a different transaction than txn',
                () => signedTxnOf(makePayment(addrA, 2n)),
            ],
        ])('rejects with 4300 an stxn that %s', (_, stxnOf) => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [],
                                stxn: stxnOf(),
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                }),
            )
        })
    })

    describe('stxn on a transaction the wallet is asked to sign', () => {
        it('rejects with 4300', () => {
            const tx = makePayment(addrA)

            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: [wrap(tx, { stxn: signedTxnOf(tx) })] },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                }),
            )
        })
    })

    describe('signers: [addr]  (single signer)', () => {
        it('signs when signers[0] equals the sender', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            signers: [addrA.toString()],
                        }),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrA.toString(),
            })
        })

        it('signs when signers[0] equals authAddr (rekey case)', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            authAddr: addrB.toString(),
                            signers: [addrB.toString()],
                        }),
                    ],
                },
                { signableAddresses: new Set([addrB.toString()]) },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrB.toString(),
            })
            expect(result.signerOverrides.get(0)).toBe(addrB.toString())
        })

        it('rejects with 4300 when signers[0] is not the sender and authAddr is absent', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrC.toString()],
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrC.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({
                        index: 0,
                        field: 'signers',
                    }),
                }),
            )
        })

        it('rejects with 4300 when signers[0] is a rekeyed sender and authAddr is absent', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrA.toString()],
                            }),
                        ],
                    },
                    {
                        signableAddresses: new Set([addrA.toString()]),
                        delegatedAddresses: new Set([addrA.toString()]),
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({
                        index: 0,
                        field: 'signers',
                    }),
                }),
            )
        })

        it('answers a rekeyed but unauthorized sender like any account it cannot sign for', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrA.toString()],
                            }),
                        ],
                    },
                    {
                        signableAddresses: new Set([addrA.toString()]),
                        delegatedAddresses: new Set([addrA.toString()]),
                        authorizedAddresses: new Set([addrB.toString()]),
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unauthorized,
                }),
            )
        })

        it('signs a rekeyed sender through its rekey when signers is absent', () => {
            const result = resolveArc0001SignTxnRequest(
                { transactions: [wrap(makePayment(addrA))] },
                {
                    signableAddresses: new Set([addrA.toString()]),
                    delegatedAddresses: new Set([addrA.toString()]),
                },
            )

            expect(result.toSign.map(t => t.index)).toEqual([0])
            expect(result.signerOverrides.size).toBe(0)
        })

        it('rejects with 4300 when authAddr is given and signers[0] disagrees', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                authAddr: addrB.toString(),
                                signers: [addrC.toString()],
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrC.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({ field: 'signers' }),
                }),
            )
        })

        // ARC-25 fails a request whose requested signature the wallet can't
        // give; skipping it would hand the dApp a group that can't commit.
        it('fails the whole request when a named signer is not held, without naming it', () => {
            const capture = (): Arc0001Error => {
                try {
                    resolveArc0001SignTxnRequest(
                        {
                            transactions: [
                                wrap(makePayment(addrA), {
                                    signers: [addrA.toString()],
                                }),
                                wrap(makePayment(addrB)),
                            ],
                        },
                        { signableAddresses: new Set([addrB.toString()]) },
                    )
                } catch (error) {
                    return error as Arc0001Error
                }
                throw new Error('expected a throw')
            }

            const error = capture()

            expect(error.code).toBe(Arc0001ErrorCode.Unauthorized)
            expect(error.message).not.toContain(addrA.toString())
            expect(error.data).toBeUndefined()
        })

        // The named key signs itself, so its own rekey (which makes it
        // unsignable through delegation) doesn't matter.
        it('signs with a held named signer even when its rekey makes it unsignable for itself', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            authAddr: addrB.toString(),
                        }),
                    ],
                },
                {
                    signableAddresses: new Set(),
                    heldAddresses: new Set([addrB.toString()]),
                },
            )

            expect(result.toSign.map(t => t.index)).toEqual([0])
            expect(result.signerOverrides.get(0)).toBe(addrB.toString())
        })

        it('records authAddr equal to the sender, so the sender signs with its own key', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            authAddr: addrA.toString(),
                        }),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.signerOverrides.get(0)).toBe(addrA.toString())
        })

        // signers: [sender] asks for the sender's own key, so a held sender
        // the wallet can't sign for (watch-only) fails the request.
        it('fails the whole request when signers names a held sender it cannot sign for', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrA.toString()],
                            }),
                        ],
                    },
                    {
                        signableAddresses: new Set(),
                        heldAddresses: new Set([addrA.toString()]),
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unauthorized,
                }),
            )
        })

        it('does not record signers[0] equal to the sender without authAddr', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), {
                            signers: [addrA.toString()],
                        }),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.signerOverrides.size).toBe(0)
        })
    })

    describe('signers: [a, b]  (multisig)', () => {
        it('rejects with 4200 — multisig is not supported', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrA.toString(), addrB.toString()],
                                msig: {
                                    version: 1,
                                    threshold: 2,
                                    addrs: [addrA.toString(), addrB.toString()],
                                },
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unsupported,
                }),
            )
        })
    })

    describe('signers: [a, b] without msig', () => {
        it('rejects with 4300', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: [addrA.toString(), addrB.toString()],
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                }),
            )
        })
    })

    describe('msig presence', () => {
        it('rejects with 4200 even when msig appears with single signer', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                msig: {
                                    version: 1,
                                    threshold: 1,
                                    addrs: [addrA.toString()],
                                },
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unsupported,
                }),
            )
        })
    })

    describe('address validity', () => {
        it('rejects with 4300 when authAddr is not a valid Algorand address', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                authAddr: 'NOT_AN_ADDRESS',
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({ field: 'authAddr' }),
                }),
            )
        })

        it('rejects with 4300 when signers contains an invalid address', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                signers: ['INVALID_ADDR'],
                            }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({ field: 'signers' }),
                }),
            )
        })

        it('rejects with 4300 when the encoded txn is not valid base64 / msgpack', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: [{ txn: 'this is not msgpack' }] },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    data: expect.objectContaining({ field: 'txn' }),
                }),
            )
        })

        // algosdk v3 rejects a zero-address rekeyTo (algokit v10
        // tolerated it). Strict rejection is intended — this asserts it stays
        // a well-formed ARC-0001 InvalidInput carrying the decode reason (not
        // an unhandled crash); transports log the relayed rejection.
        it('rejects a zero-address rekeyTo with a 4300 carrying the reason', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: [{ txn: zeroRekeyTxnBase64() }] },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                    message: expect.stringContaining('zero address'),
                    data: expect.objectContaining({ index: 0, field: 'txn' }),
                }),
            )
        })
    })

    describe('authorizedAddresses gate (e.g. WalletConnect session)', () => {
        it('still rejects (generic 4100) when the only signer is held but not authorized — without naming it', () => {
            // The held-but-unauthorized signer is skipped, so nothing is
            // signable and the request terminates at the single generic error
            // — no address and no data.index reach the wire.
            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: [wrap(makePayment(addrA))] },
                    {
                        signableAddresses: new Set([
                            addrA.toString(),
                            addrB.toString(),
                        ]),
                        authorizedAddresses: new Set([addrB.toString()]),
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unauthorized,
                }),
            )
        })

        it('still rejects (generic 4100) when an explicit signer targets a held-but-non-authorized account', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrA), {
                                authAddr: addrB.toString(),
                                signers: [addrB.toString()],
                            }),
                        ],
                    },
                    {
                        signableAddresses: new Set([
                            addrA.toString(),
                            addrB.toString(),
                        ]),
                        authorizedAddresses: new Set([addrA.toString()]),
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unauthorized,
                }),
            )
        })

        it('allows entries whose sender is a third-party (not local at all) — wallet just skips them', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA)), // local + authorized
                        wrap(makePayment(addrC)), // not local, not authorized — just skip
                    ],
                },
                {
                    signableAddresses: new Set([addrA.toString()]),
                    authorizedAddresses: new Set([addrA.toString()]),
                },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].index).toBe(0)
        })

        it('does not gate signers: [] entries — those never reach the signing path', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [wrap(makePayment(addrA), { signers: [] })],
                },
                {
                    signableAddresses: new Set([addrA.toString()]),
                    authorizedAddresses: new Set([addrB.toString()]),
                },
            )

            expect(result.toSign).toHaveLength(0)
        })

        it('gives a held-but-unauthorized signer the SAME error as a wholly unheld one — no address leak', () => {
            const context = {
                signableAddresses: new Set([
                    addrA.toString(),
                    addrB.toString(),
                ]),
                authorizedAddresses: new Set([addrB.toString()]),
            }

            const capture = (sender: Address): Arc0001Error => {
                try {
                    resolveArc0001SignTxnRequest(
                        { transactions: [wrap(makePayment(sender))] },
                        context,
                    )
                } catch (error) {
                    return error as Arc0001Error
                }
                throw new Error('expected a throw')
            }

            // addrA: held but not session-authorized. addrC: not held at all.
            const heldButUnauthorized = capture(addrA)
            const notHeldAtAll = capture(addrC)

            // Byte-identical on the wire: same message, no address, no data.
            expect(heldButUnauthorized.message).toBe(notHeldAtAll.message)
            expect(heldButUnauthorized.message).not.toContain(addrA.toString())
            expect(heldButUnauthorized.data).toBeUndefined()
        })

        it('gives a named held-but-unauthorized signer the SAME error as a named unheld one', () => {
            const context = {
                signableAddresses: new Set([
                    addrA.toString(),
                    addrB.toString(),
                ]),
                authorizedAddresses: new Set([addrA.toString()]),
            }
            const capture = (signer: Address): Arc0001Error => {
                try {
                    resolveArc0001SignTxnRequest(
                        {
                            transactions: [
                                wrap(makePayment(addrA)),
                                wrap(makePayment(addrC), {
                                    authAddr: signer.toString(),
                                }),
                            ],
                        },
                        context,
                    )
                } catch (error) {
                    return error as Arc0001Error
                }
                throw new Error('expected a throw')
            }

            const heldButUnauthorized = capture(addrB)
            const notHeldAtAll = capture(addrC)

            expect(heldButUnauthorized.message).toBe(notHeldAtAll.message)
            expect(heldButUnauthorized.code).toBe(notHeldAtAll.code)
            expect(heldButUnauthorized.message).not.toContain(addrB.toString())
        })

        it('resolves an authorized entry and skips a held-but-unauthorized one without throwing', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA)), // authorized
                        wrap(makePayment(addrB)), // held but not authorized
                    ],
                },
                {
                    signableAddresses: new Set([
                        addrA.toString(),
                        addrB.toString(),
                    ]),
                    authorizedAddresses: new Set([addrA.toString()]),
                },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].index).toBe(0)
            // The unauthorized address never enters toSign, so it's never
            // signed for — session binding is preserved by the skip.
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrA.toString(),
            })
        })

        it('leaves the webview transport (no authorizedAddresses) unaffected — a held signer still signs', () => {
            const result = resolveArc0001SignTxnRequest(
                { transactions: [wrap(makePayment(addrA))] },
                {
                    signableAddresses: new Set([
                        addrA.toString(),
                        addrB.toString(),
                    ]),
                },
            )

            expect(result.toSign).toHaveLength(1)
            expect(result.toSign[0].signer).toEqual({
                kind: 'single',
                address: addrA.toString(),
            })
        })
    })

    describe('all-unsignable requests', () => {
        it('rejects with 4100 when no requested transaction is wallet-signable', () => {
            // Post-session-approval drift (e.g. the approved account rekeyed
            // to an external key) must produce an error, not a success-shaped
            // all-null response the dApp can't act on.
            expect(() =>
                resolveArc0001SignTxnRequest(
                    {
                        transactions: [
                            wrap(makePayment(addrC)),
                            wrap(makePayment(addrC), { signers: [] }),
                        ],
                    },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.Unauthorized,
                }),
            )
        })

        it('keeps the all-null success contract when every entry is an explicit do-not-sign', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA), { signers: [] }),
                        wrap(makePayment(addrC), { signers: [] }),
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.toSign).toHaveLength(0)
        })
    })

    describe('request-size cap', () => {
        it('rejects with 4201 when transactions exceed maxTransactions', () => {
            const txns = Array.from({ length: 17 }, () =>
                wrap(makePayment(addrA)),
            )
            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: txns },
                    {
                        signableAddresses: new Set([addrA.toString()]),
                        maxTransactions: 16,
                    },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.TooManyTransactions,
                }),
            )
        })
    })

    describe('empty input', () => {
        it('rejects with 4300 when transactions is empty', () => {
            expect(() =>
                resolveArc0001SignTxnRequest(
                    { transactions: [] },
                    { signableAddresses: new Set([addrA.toString()]) },
                ),
            ).toThrow(
                expect.objectContaining({
                    code: Arc0001ErrorCode.InvalidInput,
                }),
            )
        })
    })

    describe('a multisig account beside another account', () => {
        const [a, b, c] = [addrA, addrB, addrC].map(String)
        // B is the multisig, C is rekeyed to it, A is an ordinary account.
        const context = {
            signableAddresses: new Set([a, b, c]),
            multisigAddresses: new Set([b]),
            multisigSignedAddresses: new Set([b, c]),
        }
        const resolve = (...transactions: Arc0001WalletTransaction[]) =>
            resolveArc0001SignTxnRequest({ transactions }, context)

        it.each([
            ['the multisig second', [addrA, addrB]],
            ['the multisig first', [addrB, addrA]],
            ['an account the multisig signs for', [addrA, addrC]],
            ['the multisig and an account it signs for', [addrB, addrC]],
        ])('refuses the request with 4200 with %s', (_, senders) => {
            expect(() =>
                resolve(...senders.map(sender => wrap(makePayment(sender)))),
            ).toThrow(
                expect.objectContaining({ code: Arc0001ErrorCode.Unsupported }),
            )
        })

        it('signs several transactions of the one multisig', () => {
            const { toSign } = resolve(
                wrap(makePayment(addrB)),
                wrap(makePayment(addrB, 2n)),
            )

            expect(toSign).toHaveLength(2)
        })

        it('signs the multisig part when the dApp signs the rest itself', () => {
            const { toSign } = resolve(
                wrap(makePayment(addrA), { signers: [] }),
                wrap(makePayment(addrB)),
            )

            expect(toSign.map(({ index }) => index)).toEqual([1])
        })

        it('signs a rekeyed account with its own key beside another account', () => {
            const { toSign } = resolve(
                wrap(makePayment(addrA)),
                wrap(makePayment(addrC), { authAddr: c }),
            )

            expect(toSign).toHaveLength(2)
        })
    })

    describe('mixed group', () => {
        it('handles a Folks-Finance-style group of user + contract txns', () => {
            const result = resolveArc0001SignTxnRequest(
                {
                    transactions: [
                        wrap(makePayment(addrA)), // sign
                        wrap(makePayment(addrC)), // skip (not local)
                        wrap(makePayment(addrA), { signers: [] }), // do-not-sign
                        wrap(makePayment(addrA)), // sign
                    ],
                },
                { signableAddresses: new Set([addrA.toString()]) },
            )

            expect(result.allDecoded).toHaveLength(4)
            expect(result.toSign).toHaveLength(2)
            expect(result.toSign.map(t => t.index)).toEqual([0, 3])
        })
    })

    describe('error type', () => {
        it('throws Arc0001Error instances', () => {
            try {
                resolveArc0001SignTxnRequest(
                    { transactions: [] },
                    { signableAddresses: new Set() },
                )
            } catch (e) {
                expect(e).toBeInstanceOf(Arc0001Error)
                return
            }
            throw new Error('expected resolve to throw')
        })
    })
})
