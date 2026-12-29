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
import {
    Address,
    OnApplicationComplete,
    Transaction,
    TransactionType,
} from 'algosdk'
import type { SwapQuote } from '@perawallet/wallet-core-swaps'
import { groupTransactions } from '../../blockchain'
import { simulateSwapReceived } from '../simulateSwapReceived'
import type { PeraTransaction } from '../../blockchain/models/algosdk-shapes'

type Answer = { pays?: Transaction[]; failure?: string }

/** Answers one simulated group; a throw stands for a node that didn't answer. */
const simulate = vi.fn<(txs: Transaction[]) => Answer>()

const responseOf = ({ pays = [], failure }: Answer) => ({
    txnGroups: [
        {
            failureMessage: failure,
            txnResults: [
                {
                    txnResult: {
                        innerTxns: pays.map(txn => ({ txn: { txn } })),
                    },
                },
            ],
        },
    ],
})

vi.mock('../../blockchain', async () => ({
    ...(await vi.importActual<object>('../../blockchain')),
    createWalletAlgorandClient: () => ({
        client: {
            algod: {
                simulateTransactions: (request: {
                    txnGroups: { txns: { txn: Transaction }[] }[]
                }) => ({
                    do: async () =>
                        responseOf(
                            simulate(
                                request.txnGroups[0].txns.map(({ txn }) => txn),
                            ),
                        ),
                }),
            },
        },
        newGroup: () => {
            const txs: Transaction[] = []
            return {
                addTransaction: (txn: Transaction) => txs.push(txn),
                simulate: async () => {
                    const answer = simulate(txs)
                    if (answer.failure) throw new Error(answer.failure)
                    return { simulateResponse: responseOf(answer) }
                },
            }
        },
    }),
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
const addressOf = (byte: number) => new Address(new Uint8Array(32).fill(byte))
const ME = addressOf(1)
const POOL = addressOf(2)

const suggestedParams = {
    fee: 1000n,
    minFee: 1000n,
    firstValid: 1000n,
    lastValid: 2000n,
    genesisHash: new Uint8Array(32),
}
const pay = (sender: Address, receiver: Address, amount: bigint) =>
    new Transaction({
        type: TransactionType.pay,
        sender,
        suggestedParams,
        paymentParams: { receiver, amount },
    })
const axfer = (
    sender: Address,
    receiver: Address,
    amount: bigint,
    assetIndex = 999n,
) =>
    new Transaction({
        type: TransactionType.axfer,
        sender,
        suggestedParams,
        assetTransferParams: { receiver, amount, assetIndex },
    })
const appCall = () =>
    new Transaction({
        type: TransactionType.appl,
        sender: ME,
        suggestedParams,
        appCallParams: {
            appIndex: 7n,
            onComplete: OnApplicationComplete.NoOpOC,
        },
    })

const optInGroup = () => [axfer(ME, ME, 0n)]
const swapGroup = () => groupTransactions([pay(ME, POOL, 100n), appCall()])
const feeGroup = () => [axfer(ME, POOL, 5n)]

const received = async (assetId: string, ...groups: PeraTransaction[][]) =>
    (
        await simulateSwapReceived(
            groups,
            {
                sourceAddress: ME.toString(),
                destinationAddress: ME.toString(),
                destinationAsset: { ...SCOPE, assetId },
            } as SwapQuote['request'],
            SCOPE,
        )
    ).toFixed()

const hasOptIn = (txs: Transaction[]) =>
    txs.some(tx => tx.assetTransfer?.amount === 0n)

describe('simulateSwapReceived', () => {
    beforeEach(() => {
        simulate.mockReset().mockReturnValue({})
    })

    it('sums the output asset paid to the account by app calls and by the order itself, across groups', async () => {
        simulate
            .mockReturnValueOnce({
                pays: [
                    axfer(POOL, ME, 500n),
                    axfer(ME, POOL, 7n),
                    axfer(POOL, ME, 8n, 1n),
                    pay(POOL, ME, 9n),
                ],
            })
            .mockReturnValueOnce({ pays: [axfer(POOL, ME, 30n)] })

        await expect(
            received('999', swapGroup(), [axfer(POOL, ME, 2n)]),
        ).resolves.toBe('532')
    })

    it('counts payments for an ALGO output, ignoring what the account pays', async () => {
        simulate.mockReturnValueOnce({
            pays: [pay(POOL, ME, 400n), axfer(POOL, ME, 3n)],
        })

        await expect(received('0', swapGroup())).resolves.toBe('400')
    })

    it('receives nothing when a program refuses the first group', async () => {
        simulate.mockReturnValue({
            failure:
                'logic eval error: assert failed pc=1. Details: app=7, pc=1',
        })

        await expect(received('999', swapGroup(), feeGroup())).resolves.toBe(
            '0',
        )
    })

    it.each([
        'txn dead: round 1002 outside of 1003--2003',
        'underflow on subtracting 100 from sender amount 50',
        `logic eval error: receiver error: must optin, asset 999 missing from ${ME}`,
        `logic eval error: overspend (account ${ME}, data {}, tried to spend {100})`,
    ])(
        'has no answer when the first group fails as it would on a node that is behind: %s',
        async failure => {
            simulate.mockReturnValue({ failure })

            await expect(received('999', swapGroup())).rejects.toThrow(failure)
        },
    )

    it.each([
        ['a fee', [swapGroup(), feeGroup()]],
        ['an opt-in', [optInGroup(), swapGroup()]],
    ])(
        'judges the swap when %s group could not run on its own',
        async (_, groups) => {
            simulate.mockImplementation(txs =>
                txs.some(tx => tx.type === TransactionType.appl)
                    ? { pays: [axfer(POOL, ME, 899n)] }
                    : { failure: 'underflow on subtracting' },
            )

            await expect(received('999', ...groups)).resolves.toBe('899')
        },
    )

    it('judges a swap that needs the opt-in group before it together with that group', async () => {
        simulate.mockImplementation(txs =>
            hasOptIn(txs)
                ? { pays: [axfer(POOL, ME, 900n)] }
                : { failure: 'must optin, asset 999 missing' },
        )

        await expect(received('999', optInGroup(), swapGroup())).resolves.toBe(
            '900',
        )
    })

    it('judges an opt-in and a swap that only fit in one group without the fee after them', async () => {
        const largeSwap = groupTransactions([
            pay(ME, POOL, 100n),
            ...Array.from({ length: 14 }, appCall),
        ])
        simulate.mockImplementation(txs =>
            hasOptIn(txs) && txs.length > 1
                ? { pays: [axfer(POOL, ME, 899n)] }
                : { failure: 'must optin, asset 999 missing' },
        )

        await expect(
            received('999', optInGroup(), largeSwap, feeGroup()),
        ).resolves.toBe('899')
        expect(simulate.mock.calls.map(([txs]) => txs.length)).toEqual([15, 16])
    })

    it('counts every part of a swap once when a middle one needs the group before it', async () => {
        const parts = [1n, 2n, 3n].map(amount =>
            groupTransactions([pay(ME, POOL, amount), appCall()]),
        )
        const paidFor = (txs: Transaction[]) =>
            txs.flatMap(tx =>
                tx.payment ? [axfer(POOL, ME, tx.payment.amount * 100n)] : [],
            )
        simulate.mockImplementation(txs =>
            txs.length === 2 && txs[0].payment?.amount === 2n
                ? { failure: 'logic eval error' }
                : { pays: paidFor(txs) },
        )

        await expect(received('999', ...parts)).resolves.toBe('600')
        expect(simulate.mock.calls.map(([txs]) => txs.length)).toEqual([
            2, 2, 4, 2,
        ])
    })

    it('has no answer when a later group fails alone and with the groups before it', async () => {
        simulate.mockReturnValue({ failure: 'logic eval error' })

        await expect(
            received('999', optInGroup(), swapGroup()),
        ).rejects.toThrow('logic eval error')
    })

    it('has no answer for an order made only of transfers out of the account', async () => {
        await expect(
            received('999', [pay(ME, POOL, 100n)], feeGroup()),
        ).rejects.toThrow('no group of the order can pay the account')
        expect(simulate).not.toHaveBeenCalled()
    })

    it('receives nothing when a simulated group pays nothing, even beside a transfers-only group', async () => {
        await expect(
            received('999', [pay(ME, POOL, 100n)], swapGroup()),
        ).resolves.toBe('0')
        expect(simulate).toHaveBeenCalledTimes(1)
    })

    it('has no answer when the node does not answer', async () => {
        simulate.mockImplementation(() => {
            throw new Error('algod down')
        })

        await expect(received('999', swapGroup())).rejects.toThrow('algod down')
    })
})
