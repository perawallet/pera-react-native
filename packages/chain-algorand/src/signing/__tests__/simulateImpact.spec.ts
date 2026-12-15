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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Address, Transaction, TransactionType } from 'algosdk'
import { groupTransactions } from '../../blockchain'
import {
    flattenSimulatedInnerTransactions,
    simulateInnerTransactions,
} from '../simulateImpact'

const ALGORAND_TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const ALGORAND_MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

const mockSimulate = vi.fn()
// Faithful to the real composer: it rejects any transaction that already
// carries a group id.
const mockAddTransaction = vi.fn((txn?: { group?: unknown }) => {
    if (txn?.group) {
        throw new Error(
            'Cannot add a transaction to the composer because it is already in a group',
        )
    }
})
const mockSimulateTransactions = vi.fn()
const mockCreateClient = vi.fn((_network: string) => ({
    client: {
        algod: {
            simulateTransactions: (request: unknown) => ({
                do: () => mockSimulateTransactions(request),
            }),
        },
    },
    newGroup: () => ({
        addTransaction: mockAddTransaction,
        simulate: mockSimulate,
    }),
}))

vi.mock('../../blockchain', async () => ({
    ...(await vi.importActual<object>('../../blockchain')),
    createWalletAlgorandClient: (network: string) => mockCreateClient(network),
}))

const SENDER = Address.zeroAddress()
const RECEIVER = new Address(new Uint8Array(32).fill(7))

const payment = (amount: bigint): Transaction =>
    new Transaction({
        type: TransactionType.pay,
        sender: SENDER,
        suggestedParams: {
            fee: 1000n,
            minFee: 1000n,
            firstValid: 1000n,
            lastValid: 2000n,
            genesisHash: new Uint8Array(32),
        },
        paymentParams: {
            receiver: RECEIVER,
            amount,
        },
    })

// Shape mirrors algosdk's SimulateResponse: txnGroups[].txnResults[].txnResult
// is a PendingTransactionResponse whose .innerTxns recurse the same way.
// flattenSimulatedInnerTransactions reads structurally; the cast bridges the
// loosely-typed fixture nodes to the function's narrow structural param.
const responseWith = (innerTxns: unknown[]) =>
    ({
        txnGroups: [{ txnResults: [{ txnResult: { innerTxns } }] }],
    }) as Parameters<typeof flattenSimulatedInnerTransactions>[0]

describe('flattenSimulatedInnerTransactions', () => {
    it('returns an empty list when there are no inner transactions', () => {
        expect(flattenSimulatedInnerTransactions(undefined)).toEqual([])
        expect(flattenSimulatedInnerTransactions(responseWith([]))).toEqual([])
    })

    it('maps a single inner payment to a displayable transaction', () => {
        const result = flattenSimulatedInnerTransactions(
            responseWith([{ txn: { txn: payment(7n) } }]),
        )

        expect(result).toHaveLength(1)
        expect(result[0].paymentTransaction?.amount).toBe(7n)
    })

    it('walks nested inner transactions depth-first', () => {
        const result = flattenSimulatedInnerTransactions(
            responseWith([
                {
                    txn: { txn: payment(1n) },
                    innerTxns: [{ txn: { txn: payment(2n) } }],
                },
                { txn: { txn: payment(3n) } },
            ]),
        )

        expect(result.map(tx => tx.paymentTransaction?.amount)).toEqual([
            1n,
            2n,
            3n,
        ])
    })
})

describe('simulateInnerTransactions', () => {
    const simulated = (amount: bigint) => ({
        simulateResponse: {
            txnGroups: [
                {
                    txnResults: [
                        {
                            txnResult: {
                                innerTxns: [{ txn: { txn: payment(amount) } }],
                            },
                        },
                    ],
                },
            ],
        },
    })

    it('simulates on the given network without signatures and returns the flattened inner transactions', async () => {
        mockSimulate.mockResolvedValue(simulated(5n))

        const result = await simulateInnerTransactions(
            [payment(1n)],
            ALGORAND_TESTNET,
        )

        expect(mockCreateClient).toHaveBeenCalledWith('testnet')
        expect(mockSimulate).toHaveBeenCalledWith({
            skipSignatures: true,
            allowUnnamedResources: true,
        })
        expect(result).toHaveLength(1)
        expect(result[0].paymentTransaction?.amount).toBe(5n)
    })

    it('strips the existing group id before composing, without mutating the request', async () => {
        mockSimulate.mockResolvedValue(simulated(5n))
        const grouped = groupTransactions([payment(1n), payment(2n)])
        expect(grouped[0].group).toBeDefined()

        await simulateInnerTransactions(grouped, ALGORAND_MAINNET)

        for (const [added] of mockAddTransaction.mock.calls.slice(-2)) {
            expect(added?.group).toBeUndefined()
        }
        expect(grouped[0].group).toBeDefined()
    })

    it('leaves an ungrouped request transaction untouched when the composer groups it', async () => {
        // The real composer assigns a group id to whatever it was handed;
        // the request's own object must not be the thing it was handed.
        mockSimulate.mockImplementationOnce(async () => {
            const [added] = mockAddTransaction.mock.calls.at(-1) ?? []
            groupTransactions([added as Transaction])
            return simulated(5n)
        })
        const request = payment(1n)

        await simulateInnerTransactions([request], ALGORAND_MAINNET)

        expect(request.group).toBeUndefined()
    })

    it('rejects when the simulation fails so the caller can fall back', async () => {
        mockSimulate.mockRejectedValue(new Error('simulate failed'))

        await expect(
            simulateInnerTransactions([payment(1n)], ALGORAND_MAINNET),
        ).rejects.toThrow('simulate failed')
    })

    describe('over the group-size limit', () => {
        beforeEach(() => {
            mockSimulateTransactions.mockReset()
            mockSimulate.mockClear()
            mockAddTransaction.mockClear()
            mockCreateClient.mockClear()
        })

        const innerResponse = (amount: bigint, failureMessage?: string) => ({
            txnGroups: [
                {
                    ...(failureMessage ? { failureMessage } : {}),
                    txnResults: [
                        {
                            txnResult: {
                                innerTxns: [{ txn: { txn: payment(amount) } }],
                            },
                        },
                    ],
                },
            ],
        })
        const twoGroupsOfNine = () => [
            ...groupTransactions(Array.from({ length: 9 }, () => payment(1n))),
            ...groupTransactions(Array.from({ length: 9 }, () => payment(2n))),
        ]
        const requestedGroupSizes = () =>
            mockSimulateTransactions.mock.calls.map(
                ([request]) =>
                    (
                        request as {
                            txnGroups: { txns: unknown[] }[]
                        }
                    ).txnGroups.map(group => group.txns.length),
            )

        it('sends one request per group instead of composing one oversized group', async () => {
            mockSimulateTransactions.mockResolvedValue(innerResponse(5n))
                await simulateInnerTransactions(twoGroupsOfNine(), ALGORAND_TESTNET)

            expect(requestedGroupSizes()).toEqual([[9], [9]])
            expect(mockAddTransaction).not.toHaveBeenCalled()
            expect(mockSimulate).not.toHaveBeenCalled()
            expect(mockCreateClient).toHaveBeenCalledWith('testnet')
        })

        it('sends each group with its original group id and the simulation flags', async () => {
            mockSimulateTransactions.mockResolvedValue(innerResponse(5n))
            const txs = twoGroupsOfNine()

            await simulateInnerTransactions(txs, ALGORAND_MAINNET)

            const [first, second] = mockSimulateTransactions.mock.calls.map(
                ([request]) => request,
            )
            expect(first.allowEmptySignatures).toBe(true)
            expect(first.allowUnnamedResources).toBe(true)
            expect(first.fixSigners).toBe(true)
            expect(first.txnGroups[0].txns[0].txn.group).toEqual(txs[0].group)
            expect(second.txnGroups[0].txns[0].txn.group).toEqual(txs[9].group)
            expect(txs[0].group).toBeDefined()
        })

        it('simulates an ungrouped transaction as its own request, in request order', async () => {
            mockSimulateTransactions.mockResolvedValue(innerResponse(5n))
            const txs = [
                ...groupTransactions(
                    Array.from({ length: 16 }, () => payment(1n)),
                ),
                payment(2n),
            ]

            await simulateInnerTransactions(txs, ALGORAND_MAINNET)

            expect(requestedGroupSizes()).toEqual([[16], [1]])
        })

        it('concatenates the inner transactions of every group in request order', async () => {
            mockSimulateTransactions
                .mockResolvedValueOnce(innerResponse(5n))
                .mockResolvedValueOnce(innerResponse(7n))

            const result = await simulateInnerTransactions(
                twoGroupsOfNine(),
                ALGORAND_MAINNET,
            )

            expect(
                result.map(tx => tx.paymentTransaction?.amount),
            ).toEqual([5n, 7n])
        })

        it('rejects with the failure message and skips later groups', async () => {
            mockSimulateTransactions.mockResolvedValueOnce(
                innerResponse(5n, 'logic eval error'),
            )

            await expect(
                simulateInnerTransactions(twoGroupsOfNine(), ALGORAND_MAINNET),
            ).rejects.toThrow('logic eval error')
            expect(mockSimulateTransactions).toHaveBeenCalledTimes(1)
        })

        it('rejects when algod rejects the request', async () => {
            mockSimulateTransactions.mockRejectedValueOnce(
                new Error('algod down'),
            )

            await expect(
                simulateInnerTransactions(twoGroupsOfNine(), ALGORAND_MAINNET),
            ).rejects.toThrow('algod down')
        })

        it('keeps the composer path for exactly 16 transactions across two groups', async () => {
            mockSimulate.mockResolvedValue(simulated(5n))
            const txs = [
                ...groupTransactions(
                    Array.from({ length: 8 }, () => payment(1n)),
                ),
                ...groupTransactions(
                    Array.from({ length: 8 }, () => payment(2n)),
                ),
            ]

            await simulateInnerTransactions(txs, ALGORAND_MAINNET)

            expect(mockSimulate).toHaveBeenCalledTimes(1)
            expect(mockSimulateTransactions).not.toHaveBeenCalled()
        })
    })
})
