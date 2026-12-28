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
    makeKeyRegistrationTxnWithSuggestedParamsFromObject,
} from 'algosdk'

const mocks = vi.hoisted(() => {
    const calls: Array<[string, Record<string, unknown>]> = []
    const composer = {
        addPayment: vi.fn(),
        addAssetTransfer: vi.fn(),
        addAssetOptIn: vi.fn(),
        build: vi.fn(),
    }
    return {
        calls,
        composer,
        payment: vi.fn(),
        offlineKeyRegistration: vi.fn(),
        onlineKeyRegistration: vi.fn(),
        createWalletAlgorandClient: vi.fn(),
    }
})

vi.mock('../../blockchain', async importOriginal => ({
    ...(await importOriginal<typeof import('../../blockchain')>()),
    createWalletAlgorandClient: mocks.createWalletAlgorandClient,
}))

import {
    FeeAboveShownError,
    InvalidSendParamsError,
} from '@perawallet/wallet-core-transactions'
import { ALGORAND_CHAIN_ID } from '../../chain-id'
import {
    buildExpressTransferTxs,
    buildKeyRegistrationTx,
    buildOptInTxs,
    buildOptOutGroups,
    buildRekeyTx,
    buildTransferTxs,
} from '../builders'

import { encodeTransaction } from '../../blockchain'

const scope = { chainId: ALGORAND_CHAIN_ID, networkId: 'testnet' } as const
const TXNS = [{ id: 'one' }, { id: 'two' }]

// Every composer call is recorded in order so group layout can be asserted.
const record = (name: string) =>
    vi.fn((params: Record<string, unknown>) => {
        mocks.calls.push([name, params])
        return mocks.composer
    })

const micro = (value: unknown) => (value as { microAlgos: bigint }).microAlgos

describe('Algorand transaction builders', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.calls.length = 0
        mocks.composer.addPayment.mockImplementation(record('payment'))
        mocks.composer.addAssetTransfer.mockImplementation(record('transfer'))
        mocks.composer.addAssetOptIn.mockImplementation(record('optIn'))
        mocks.composer.build.mockResolvedValue({
            transactions: TXNS.map(txn => ({ txn })),
        })
        mocks.createWalletAlgorandClient.mockReturnValue({
            newGroup: () => mocks.composer,
            getSuggestedParams: vi.fn().mockResolvedValue({ minFee: 1000n }),
            createTransaction: {
                payment: mocks.payment,
                offlineKeyRegistration: mocks.offlineKeyRegistration,
                onlineKeyRegistration: mocks.onlineKeyRegistration,
            },
        })
    })

    it("builds against the scope's network client", async () => {
        await buildOptInTxs({ scope, sender: 'S', assetId: '1' })

        expect(mocks.createWalletAlgorandClient).toHaveBeenCalledWith('testnet')
    })

    describe('the fee the user was shown', () => {
        const pricedAt = (fee: bigint) =>
            mocks.composer.build.mockResolvedValue({
                transactions: [{ txn: { id: 'one', fee } }],
            })

        it.each([
            [
                'send',
                () =>
                    buildTransferTxs({
                        scope,
                        sender: 'S',
                        receiver: 'R',
                        amount: 5n,
                        assetId: '0',
                    }),
            ],
            [
                'opt-in',
                () => buildOptInTxs({ scope, sender: 'S', assetId: '1' }),
            ],
            [
                'opt-out',
                () =>
                    buildOptOutGroups({
                        scope,
                        optOuts: [{ sender: 'S', assetId: '1', creator: 'C' }],
                    }),
            ],
        ])(
            'refuses a %s the node prices above its min fee',
            async (_kind, build) => {
                pricedAt(1_000_000n)

                await expect(build()).rejects.toBeInstanceOf(FeeAboveShownError)
            },
        )

        it('builds a send priced at the min fee', async () => {
            pricedAt(1000n)

            await expect(
                buildTransferTxs({
                    scope,
                    sender: 'S',
                    receiver: 'R',
                    amount: 5n,
                    assetId: '0',
                }),
            ).resolves.toHaveLength(1)
        })

        it('leaves an express group above the min fee to its review', async () => {
            pricedAt(1_000_000n)

            await expect(
                buildExpressTransferTxs({
                    scope,
                    sender: 'S',
                    receiver: 'R',
                    assetId: '99',
                    amount: 5n,
                    funding: 0n,
                }),
            ).resolves.toHaveLength(1)
        })

        it('allows up to the explicit fee the caller passed', async () => {
            pricedAt(3000n)

            await expect(
                buildTransferTxs({
                    scope,
                    sender: 'S',
                    receiver: 'R',
                    amount: 5n,
                    assetId: '0',
                    fee: 3000n,
                }),
            ).resolves.toHaveLength(1)
        })

        describe('with fee review', () => {
            const send = () =>
                buildTransferTxs({
                    scope,
                    sender: 'S',
                    receiver: 'R',
                    amount: 5n,
                    assetId: '0',
                    fee: 3000n,
                    allowFeeReview: true,
                })

            it('lets the node size the fee and raises it to the explicit fee', async () => {
                pricedAt(1000n)

                const [txn] = await send()

                expect(txn.fee).toBe(3000n)
                expect(mocks.calls[0][1]).not.toHaveProperty('staticFee')
            })

            it('keeps a node fee above the explicit fee for review', async () => {
                pricedAt(1_000_000n)

                const [txn] = await send()

                expect(txn.fee).toBe(1_000_000n)
            })
        })
    })

    describe('buildTransferTxs', () => {
        const base = { scope, sender: 'S', receiver: 'R', amount: 5n }

        it('sends ALGO as a payment carrying the note and no fee key by default', async () => {
            const result = await buildTransferTxs({
                ...base,
                assetId: '0',
                note: 'hi',
            })

            expect(result).toEqual(TXNS)
            const [name, params] = mocks.calls[0]
            expect(name).toBe('payment')
            expect(params).toMatchObject({
                sender: 'S',
                receiver: 'R',
                note: 'hi',
            })
            expect(micro(params.amount)).toBe(5n)
            expect(params).not.toHaveProperty('staticFee')
            expect(params).not.toHaveProperty('closeRemainderTo')
        })

        it('sweeps the balance with a zero-amount payment when closing the account', async () => {
            await buildTransferTxs({
                ...base,
                assetId: '0',
                isCloseAccount: true,
            })

            const [, params] = mocks.calls[0]
            expect(params).toMatchObject({ closeRemainderTo: 'R' })
            expect(micro(params.amount)).toBe(0n)
        })

        it('sends a token as an asset transfer', async () => {
            await buildTransferTxs({ ...base, assetId: '99' })

            const [name, params] = mocks.calls[0]
            expect(name).toBe('transfer')
            expect(params).toMatchObject({ assetId: 99n, amount: 5n })
        })

        it('forces the fee only when the caller passes one', async () => {
            await buildTransferTxs({ ...base, assetId: '0', fee: 3000n })

            expect(micro(mocks.calls[0][1].staticFee)).toBe(3000n)
        })
    })

    describe('buildExpressTransferTxs', () => {
        const base = {
            scope,
            sender: 'S',
            receiver: 'R',
            assetId: '99',
            amount: 5n,
        }

        it('funds the receiver, opts it in, then transfers', async () => {
            await buildExpressTransferTxs({ ...base, funding: 201000n })

            expect(mocks.calls.map(([name]) => name)).toEqual([
                'payment',
                'optIn',
                'transfer',
            ])
            expect(micro(mocks.calls[0][1].amount)).toBe(201000n)
            expect(mocks.calls[1][1]).toMatchObject({
                sender: 'R',
                assetId: 99n,
            })
        })

        it('skips the funding payment when nothing is needed', async () => {
            await buildExpressTransferTxs({ ...base, funding: 0n })

            expect(mocks.calls.map(([name]) => name)).toEqual([
                'optIn',
                'transfer',
            ])
        })

        it('applies each party its own fee override', async () => {
            await buildExpressTransferTxs({
                ...base,
                funding: 1n,
                senderFee: 3000n,
                receiverFee: undefined,
            })

            const [payment, optIn, transfer] = mocks.calls.map(([, p]) => p)
            expect(micro(payment.staticFee)).toBe(3000n)
            expect(optIn).not.toHaveProperty('staticFee')
            expect(micro(transfer.staticFee)).toBe(3000n)
        })
    })

    describe('buildOptOutGroups', () => {
        const optOut = (assetId: string) => ({
            sender: 'S',
            assetId,
            creator: `C${assetId}`,
        })
        const optOuts = (count: number) =>
            Array.from({ length: count }, (_, i) => optOut(String(i + 1)))

        // One recording composer per newGroup() call, each built once with the
        // transactions it was handed.
        const useComposerPerGroup = () => {
            const composers: Array<{
                assetIds: bigint[]
                build: ReturnType<typeof vi.fn>
            }> = []
            mocks.createWalletAlgorandClient.mockReturnValue({
                newGroup: () => {
                    const composer = {
                        assetIds: [] as bigint[],
                        addAssetTransfer: vi.fn(
                            (params: { assetId: bigint }) => {
                                composer.assetIds.push(params.assetId)
                                return composer
                            },
                        ),
                        build: vi.fn(async () => ({
                            transactions: composer.assetIds.map(assetId => ({
                                txn: { assetId },
                            })),
                        })),
                    }
                    composers.push(composer)
                    return composer
                },
                getSuggestedParams: vi
                    .fn()
                    .mockResolvedValue({ minFee: 1000n }),
            })
            return composers
        }

        it('closes each holding to its creator', async () => {
            await buildOptOutGroups({
                scope,
                optOuts: [
                    { sender: 'S', assetId: '1', creator: 'C1' },
                    { sender: 'S', assetId: '2', creator: 'C2' },
                ],
            })

            expect(mocks.calls.map(([, p]) => p)).toEqual([
                {
                    sender: 'S',
                    receiver: 'S',
                    assetId: 1n,
                    amount: 0n,
                    closeAssetTo: 'C1',
                },
                {
                    sender: 'S',
                    receiver: 'S',
                    assetId: 2n,
                    amount: 0n,
                    closeAssetTo: 'C2',
                },
            ])
        })

        it('builds exactly 16 opt-outs as one group', async () => {
            const composers = useComposerPerGroup()

            const groups = await buildOptOutGroups({
                scope,
                optOuts: optOuts(16),
            })

            expect(groups).toHaveLength(1)
            expect(groups[0]).toHaveLength(16)
            expect(composers).toHaveLength(1)
        })

        it('splits 17 opt-outs into a group of 16 and a group of 1, in order', async () => {
            const composers = useComposerPerGroup()

            const groups = await buildOptOutGroups({
                scope,
                optOuts: optOuts(17),
            })

            expect(groups.map(group => group.length)).toEqual([16, 1])
            expect(
                groups
                    .flat()
                    .map(
                        txn => (txn as unknown as { assetId: bigint }).assetId,
                    ),
            ).toEqual(optOuts(17).map(o => BigInt(o.assetId)))
            expect(composers.map(c => c.build.mock.calls.length)).toEqual([
                1, 1,
            ])
        })
    })

    describe('an asset id that is not canonical decimal', () => {
        const transfer = { scope, sender: 'S', receiver: 'R', amount: 5n }

        it.each([
            [
                'a send',
                (assetId: string) => buildTransferTxs({ ...transfer, assetId }),
            ],
            [
                'an express send',
                (assetId: string) =>
                    buildExpressTransferTxs({
                        ...transfer,
                        assetId,
                        funding: 1n,
                    }),
            ],
            [
                'an opt-in',
                (assetId: string) =>
                    buildOptInTxs({ scope, sender: 'S', assetId }),
            ],
            [
                'an opt-out in a later group',
                (assetId: string) =>
                    buildOptOutGroups({
                        scope,
                        optOuts: [
                            ...Array.from({ length: 16 }, () => ({
                                sender: 'S',
                                assetId: '1',
                                creator: 'C',
                            })),
                            { sender: 'S', assetId, creator: 'C' },
                        ],
                    }),
            ],
        ])('rejects %s and builds nothing', async (_kind, build) => {
            for (const assetId of ['', '0x0']) {
                await expect(build(assetId)).rejects.toBeInstanceOf(
                    InvalidSendParamsError,
                )
            }
            expect(mocks.composer.build).not.toHaveBeenCalled()
        })
    })

    describe('buildRekeyTx', () => {
        const params = {
            scope,
            sourceAddress: 'SRC',
            authorityAddress: 'TGT',
        }

        it('keeps the auto-sized transaction when it already pays the minimum', async () => {
            const draft = { id: 'draft', fee: 2000n }
            mocks.payment.mockResolvedValueOnce(draft)

            const result = await buildRekeyTx({ ...params, minFee: 1500n })

            expect(result).toBe(draft)
            expect(mocks.payment).toHaveBeenCalledTimes(1)
            expect(mocks.payment.mock.calls[0][0]).toMatchObject({
                sender: 'SRC',
                receiver: 'SRC',
                rekeyTo: 'TGT',
            })
            expect(mocks.payment.mock.calls[0][0]).not.toHaveProperty(
                'staticFee',
            )
        })

        it('rebuilds with the minimum fee when the auto-sized fee falls short', async () => {
            const rebuilt = { id: 'rebuilt' }
            mocks.payment
                .mockResolvedValueOnce({ id: 'draft', fee: 1000n })
                .mockResolvedValueOnce(rebuilt)

            const result = await buildRekeyTx({ ...params, minFee: 3000n })

            expect(result).toBe(rebuilt)
            expect(mocks.payment).toHaveBeenCalledTimes(2)
            expect(micro(mocks.payment.mock.calls[1][0].staticFee)).toBe(3000n)
        })
    })

    describe('buildKeyRegistrationTx', () => {
        const note = new Uint8Array([1])
        const keyreg = (sender: Address) =>
            makeKeyRegistrationTxnWithSuggestedParamsFromObject({
                sender,
                nonParticipation: false,
                suggestedParams: {
                    fee: 1000,
                    flatFee: true,
                    firstValid: 1,
                    lastValid: 1000,
                    genesisHash: new Uint8Array(32),
                    genesisID: 'testnet-v1.0',
                },
            })

        it('builds an offline registration with the fee and note', async () => {
            mocks.offlineKeyRegistration.mockResolvedValueOnce(
                keyreg(Address.zeroAddress()),
            )

            await buildKeyRegistrationTx({
                kind: 'offline',
                scope,
                sender: 'S',
                note,
                fee: 2000n,
            })

            const arg = mocks.offlineKeyRegistration.mock.calls[0][0]
            expect(arg).toMatchObject({ sender: 'S', note })
            expect(micro(arg.staticFee)).toBe(2000n)
        })

        it('forwards every participation field of an online registration', async () => {
            const keys = {
                voteKey: new Uint8Array([1]),
                selectionKey: new Uint8Array([2]),
                stateProofKey: new Uint8Array([3]),
            }
            mocks.onlineKeyRegistration.mockResolvedValueOnce(
                keyreg(Address.zeroAddress()),
            )

            await buildKeyRegistrationTx({
                kind: 'online',
                scope,
                sender: 'S',
                ...keys,
                voteFirst: 10n,
                voteLast: 20n,
                voteKeyDilution: 5n,
            })

            const arg = mocks.onlineKeyRegistration.mock.calls[0][0]
            expect(arg).toMatchObject({
                sender: 'S',
                ...keys,
                voteFirst: 10n,
                voteLast: 20n,
                voteKeyDilution: 5n,
                staticFee: undefined,
            })
        })

        it.each(['offline', 'online'] as const)(
            'returns a %s registration normalized through the wire encoding',
            async kind => {
                const built = keyreg(Address.zeroAddress())
                mocks.offlineKeyRegistration.mockResolvedValueOnce(built)
                mocks.onlineKeyRegistration.mockResolvedValueOnce(built)
                const params =
                    kind === 'offline'
                        ? ({ kind, scope, sender: 'S' } as const)
                        : ({
                              kind,
                              scope,
                              sender: 'S',
                              voteKey: new Uint8Array([1]),
                              selectionKey: new Uint8Array([2]),
                              stateProofKey: new Uint8Array([3]),
                              voteFirst: 10n,
                              voteLast: 20n,
                              voteKeyDilution: 5n,
                          } as const)

                const result = await buildKeyRegistrationTx(params)

                expect(result).not.toBe(built)
                expect(encodeTransaction(result)).toEqual(
                    encodeTransaction(built),
                )
            },
        )
    })
})
