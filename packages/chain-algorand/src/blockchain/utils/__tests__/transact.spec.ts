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

import { describe, it, expect, vi, afterEach } from 'vitest'
import {
    Address,
    encodeMsgpack,
    makeApplicationCallTxnFromObject,
    msgpackRawEncode,
    OnApplicationComplete,
    SignedTransaction,
    makePaymentTxnWithSuggestedParamsFromObject,
    decodeSignedTransaction,
    decodeUnsignedTransaction,
} from 'algosdk'
import { generateKey, signCompressed } from 'falcon-1024'
import {
    asAlgosdkTransaction,
    compactSignedResults,
    decodeSignedTransaction as decodeSigned,
    decodeTransaction,
    encodeSignedTransaction,
    encodeTransactionRaw,
    groupTransactions,
} from '..'
import {
    assemblePQSignedTransaction,
    deriveQuantumAddress,
    pqSigningDigest,
} from '../../pq/quantumAdapter'
import type { PeraSignedTransaction } from '../../models/algosdk-shapes'

describe('utils/transact — compactSignedResults', () => {
    it('drops null padding slots and preserves the order and identity of the rest', () => {
        const first = {
            sig: new Uint8Array([1]),
        } as unknown as PeraSignedTransaction
        const second = {
            sig: new Uint8Array([2]),
        } as unknown as PeraSignedTransaction

        const compacted = compactSignedResults([
            null,
            first,
            null,
            second,
            null,
        ])

        expect(compacted).toEqual([first, second])
        expect(compacted[0]).toBe(first)
        expect(compacted[1]).toBe(second)
    })

    it('returns an empty array for all-null input', () => {
        expect(compactSignedResults([null, null])).toEqual([])
    })
})

describe('utils/transact — pqsig transactions use the ordinary encoding path', () => {
    it('msgpack-encodes a pqsig SignedTransaction like any other', () => {
        const { publicKey, privateKey } = generateKey(
            new Uint8Array(48).fill(5),
        )
        const sender = deriveQuantumAddress(publicKey)
        const txn = makePaymentTxnWithSuggestedParamsFromObject({
            sender,
            receiver: sender,
            amount: 1n,
            suggestedParams: {
                fee: 1000n,
                minFee: 1000n,
                firstValid: 1n,
                lastValid: 1001n,
                genesisID: 'testnet-v1.0',
                genesisHash: new Uint8Array(32).fill(9),
            },
        })
        const signed = assemblePQSignedTransaction({
            txn,
            signature: {
                schemeId: 'falcon1024',
                publicKey,
                signature: signCompressed(privateKey, pqSigningDigest(txn)),
            },
        })

        expect(encodeSignedTransaction(signed)).toEqual(encodeMsgpack(signed))
        expect(
            decodeSignedTransaction(encodeSignedTransaction(signed)).pqsig,
        ).toBeDefined()
    })
})

describe('utils/transact — algosdk narrowing', () => {
    const makePayment = (amount: number) =>
        makePaymentTxnWithSuggestedParamsFromObject({
            sender: Address.zeroAddress(),
            receiver: Address.zeroAddress(),
            amount,
            suggestedParams: {
                fee: 1000,
                flatFee: true,
                firstValid: 1,
                lastValid: 1000,
                genesisHash: new Uint8Array(32),
                genesisID: 'testnet-v1.0',
            },
        })

    it('returns the same instance from asAlgosdkTransaction', () => {
        const txn = makePayment(1)

        expect(asAlgosdkTransaction(txn)).toBe(txn)
    })

    it("groups in place and returns the caller's array", () => {
        const input = [makePayment(1), makePayment(2)]

        const grouped = groupTransactions(input)

        expect(grouped).toBe(input)
        expect(grouped[0].group).toBeDefined()
        expect(grouped[0].group).toEqual(grouped[1].group)
    })
})

describe('transactions the wallet refuses to decode', () => {
    const PARAMS = {
        fee: 1000n,
        minFee: 1000n,
        firstValid: 1n,
        lastValid: 1000n,
        genesisHash: new Uint8Array(32).fill(7),
        genesisID: 'mainnet-v1.0',
    }
    const appCallWith = (
        references: Partial<
            Parameters<typeof makeApplicationCallTxnFromObject>[0]
        >,
    ) =>
        makeApplicationCallTxnFromObject({
            sender: new Address(new Uint8Array(32).fill(1)),
            appIndex: 77n,
            onComplete: OnApplicationComplete.NoOpOC,
            suggestedParams: PARAMS,
            ...references,
        })
    const ids = (count: number) =>
        Array.from({ length: count }, (_, i) => BigInt(i + 300))
    const LISTS = {
        accounts: (count: number) => ({
            accounts: ids(count).map(
                () => new Address(new Uint8Array(32).fill(2)),
            ),
        }),
        foreignApps: (count: number) => ({ foreignApps: ids(count) }),
        foreignAssets: (count: number) => ({ foreignAssets: ids(count) }),
        boxes: (count: number) => ({
            boxes: ids(count).map(() => ({
                appIndex: 77n,
                name: new Uint8Array([1]),
            })),
        }),
        access: (count: number) => ({
            access: ids(count).map(appIndex => ({ appIndex })),
        }),
    }

    it.each(Object.entries(LISTS))(
        'refuses an app call with an oversized %s list, signed or not',
        (_, listOf) => {
            const txn = appCallWith(listOf(33))

            expect(() => decodeTransaction(encodeTransactionRaw(txn))).toThrow(
                'references',
            )
            expect(() =>
                decodeSigned(
                    encodeMsgpack(
                        new SignedTransaction({
                            txn,
                            sig: new Uint8Array(64).fill(1),
                        }),
                    ),
                ),
            ).toThrow('references')
        },
    )

    it('refuses a state proof, signed or not', () => {
        const txn = {
            type: 'stpf',
            snd: new Uint8Array(32).fill(1),
            fv: 1,
            lv: 1000,
            gh: PARAMS.genesisHash,
        }

        expect(() => decodeTransaction(msgpackRawEncode(txn))).toThrow(
            'state proof',
        )
        expect(() =>
            decodeSigned(
                msgpackRawEncode({ sig: new Uint8Array(64).fill(1), txn }),
            ),
        ).toThrow('state proof')
    })

    it.each([
        ['accounts', 8],
        ['foreignApps', 8],
        ['foreignAssets', 8],
        ['boxes', 8],
        ['access', 16],
    ] as const)('decodes the %s the network allows', (list, max) => {
        const bytes = encodeTransactionRaw(appCallWith(LISTS[list](max)))

        expect(encodeTransactionRaw(decodeTransaction(bytes))).toEqual(bytes)
    })
})

describe('algosdk msgpack decoding', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('never sizes an array from the length the bytes claim', () => {
        const claimed = 0x01ffffff
        const header = new Uint8Array([0xdd, 0x01, 0xff, 0xff, 0xff])
        const requested: unknown[] = []
        vi.stubGlobal(
            'Array',
            new Proxy(Array, {
                construct: (target, args, newTarget) => {
                    requested.push(args[0])
                    return Reflect.construct(target, args, newTarget)
                },
            }),
        )

        expect(() => decodeUnsignedTransaction(header)).toThrow()

        expect(requested).not.toContain(claimed)
    })
})
