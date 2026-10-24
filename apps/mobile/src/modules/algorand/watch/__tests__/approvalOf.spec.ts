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

import { describe, expect, it, vi } from 'vitest'
import {
    Address,
    assignGroupID,
    encodeUnsignedTransaction,
    makeApplicationNoOpTxnFromObject,
    makeAssetConfigTxnWithSuggestedParamsFromObject,
    makeAssetFreezeTxnWithSuggestedParamsFromObject,
    makeAssetTransferTxnWithSuggestedParamsFromObject,
    makeKeyRegistrationTxnWithSuggestedParamsFromObject,
    makePaymentTxnWithSuggestedParamsFromObject,
    multisigAddress,
    Transaction,
    TransactionType,
} from 'algosdk'
import { Decimal } from 'decimal.js'
import {
    LEGACY_CHAIN_ID,
    type ChainScope,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    decodeUnsignedAlgorandTransaction,
    toUnsignedAlgorandTransaction,
    withAlgorandAuthorizer,
} from '@perawallet/wallet-core-chain-algorand/signing'
import { decodeFromBase64 } from '@perawallet/wallet-core-shared'
import { approvalOf } from '../approvalOf'

// The shared mocks leave out the account store the unsigned-transaction wrapper
// reads and the real view mapper and genesis-hash check that approvalOf relies on.
vi.mock('@perawallet/wallet-core-accounts', async () =>
    vi.importActual<object>('@perawallet/wallet-core-accounts'),
)
vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', async () =>
    vi.importActual<object>(
        '@perawallet/wallet-core-chain-algorand/blockchain',
    ),
)

const MAINNET: ChainScope = { chainId: LEGACY_CHAIN_ID, networkId: 'mainnet' }

const addressOf = (byte: number): string =>
    new Address(new Uint8Array(32).fill(byte)).toString()

const SENDER = addressOf(1)
const RECEIVER = addressOf(2)
const OTHER = addressOf(3)

// Re-wrapped so it is the same realm algosdk's Transaction validates against.
const MAINNET_GENESIS_HASH = new Uint8Array(
    decodeFromBase64('wGHE2Pwdvd7S12BL5FaOP20EGYesN73ktiC1qzkkit8='),
)

// The phone's review flags a fee above this, so the watch refuses past it too.
const FEE_ALLOWANCE = 500_000n

const suggestedParams = ({
    fee = 1000n,
    genesisHash = MAINNET_GENESIS_HASH,
}: { fee?: bigint; genesisHash?: Uint8Array } = {}) => ({
    fee,
    minFee: 1000n,
    flatFee: true,
    firstValid: 1000n,
    lastValid: 2000n,
    genesisID: 'mainnet-v1.0',
    genesisHash,
})

const payment = (
    overrides: Partial<
        Parameters<typeof makePaymentTxnWithSuggestedParamsFromObject>[0]
    > = {},
): Transaction =>
    makePaymentTxnWithSuggestedParamsFromObject({
        sender: SENDER,
        receiver: RECEIVER,
        amount: 2_500_000n,
        suggestedParams: suggestedParams(),
        ...overrides,
    })

const assetTransfer = (
    overrides: Partial<
        Parameters<typeof makeAssetTransferTxnWithSuggestedParamsFromObject>[0]
    > = {},
): Transaction =>
    makeAssetTransferTxnWithSuggestedParamsFromObject({
        sender: SENDER,
        receiver: RECEIVER,
        assetIndex: 31_566_704,
        amount: 12_500_000n,
        suggestedParams: suggestedParams(),
        ...overrides,
    })

const unsigned = (transaction: Transaction): UnsignedTransaction =>
    toUnsignedAlgorandTransaction(transaction, MAINNET)

describe('approvalOf', () => {
    describe('approves', () => {
        it('a plain payment', () => {
            const transaction = payment()

            const result = approvalOf([unsigned(transaction)])

            expect(result).toEqual({
                isApprovable: true,
                transfer: {
                    kind: 'payment',
                    sender: SENDER,
                    receiver: RECEIVER,
                    signer: SENDER,
                    isMultisig: false,
                    assetId: '0',
                    amount: new Decimal('2500000'),
                    fee: new Decimal('1000'),
                    fingerprint: transaction.txID(),
                },
            })
        })

        it('an asset transfer', () => {
            const transaction = assetTransfer()

            const result = approvalOf([unsigned(transaction)])

            expect(result).toEqual({
                isApprovable: true,
                transfer: {
                    kind: 'asset-transfer',
                    sender: SENDER,
                    receiver: RECEIVER,
                    signer: SENDER,
                    isMultisig: false,
                    assetId: '31566704',
                    amount: new Decimal('12500000'),
                    fee: new Decimal('1000'),
                    fingerprint: transaction.txID(),
                },
            })
        })

        it('an amount past 2^53 without losing a unit', () => {
            const amount = 18_446_744_073_709_551_615n

            const result = approvalOf([unsigned(payment({ amount }))])

            expect(result).toMatchObject({
                isApprovable: true,
                transfer: { amount: new Decimal(amount.toString()) },
            })
        })

        it('gives a different fingerprint when any signed field changes', () => {
            const base = approvalOf([unsigned(payment())])
            const changedReceiver = approvalOf([
                unsigned(payment({ receiver: OTHER })),
            ])
            const changedNote = approvalOf([
                unsigned(payment({ note: new Uint8Array([1]) })),
            ])

            const fingerprints = [base, changedReceiver, changedNote].map(
                result =>
                    result.isApprovable ? result.transfer.fingerprint : null,
            )

            expect(new Set(fingerprints).size).toBe(3)
        })

        it('a fee exactly at the allowance', () => {
            const transaction = payment({
                suggestedParams: suggestedParams({ fee: FEE_ALLOWANCE }),
            })

            expect(approvalOf([unsigned(transaction)])).toMatchObject({
                isApprovable: true,
                transfer: { fee: new Decimal(FEE_ALLOWANCE.toString()) },
            })
        })

        // The fingerprint covers what is signed, so who signs travels beside it.
        it('names the authority that signs instead of the sender', () => {
            const result = approvalOf([
                withAlgorandAuthorizer(unsigned(payment()), OTHER),
            ])

            expect(result).toMatchObject({
                isApprovable: true,
                transfer: { sender: SENDER, signer: OTHER, isMultisig: false },
            })
        })

        it('marks a transaction a multisig signs', () => {
            const multisig = {
                version: 1,
                threshold: 1,
                addresses: [SENDER, OTHER],
            }
            const joint = multisigAddress({
                version: 1,
                threshold: 1,
                addrs: [SENDER, OTHER],
            }).toString()

            const result = approvalOf([
                decodeUnsignedAlgorandTransaction(
                    encodeUnsignedTransaction(payment({ sender: joint })),
                    MAINNET,
                    multisig,
                ),
            ])

            expect(result).toMatchObject({
                isApprovable: true,
                transfer: { sender: joint, signer: joint, isMultisig: true },
            })
        })
    })

    describe('refuses', () => {
        it('a group', () => {
            const [first, second] = assignGroupID([
                payment(),
                payment({ receiver: OTHER }),
            ])

            expect(approvalOf([unsigned(first!), unsigned(second!)])).toEqual({
                isApprovable: false,
                reason: 'group',
            })
        })

        it('a single transaction that carries a group id', () => {
            const [first] = assignGroupID([payment(), payment()])

            expect(approvalOf([unsigned(first!)])).toEqual({
                isApprovable: false,
                reason: 'group',
            })
        })

        it('an empty request', () => {
            expect(approvalOf([])).toEqual({
                isApprovable: false,
                reason: 'group',
            })
        })

        it('a rekey', () => {
            const transaction = payment({ rekeyTo: OTHER })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'rekey',
            })
        })

        it('close-remainder-to', () => {
            const transaction = payment({ closeRemainderTo: OTHER })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'close',
            })
        })

        it('asset close-to', () => {
            const transaction = assetTransfer({ closeRemainderTo: OTHER })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'close',
            })
        })

        it('a clawback', () => {
            const transaction = assetTransfer({ assetSender: OTHER })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'clawback',
            })
        })

        it('an opt-in', () => {
            const transaction = assetTransfer({ receiver: SENDER, amount: 0n })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'opt-in-out',
            })
        })

        it('a zero amount', () => {
            expect(approvalOf([unsigned(payment({ amount: 0n }))])).toEqual({
                isApprovable: false,
                reason: 'zero-amount',
            })
            expect(
                approvalOf([unsigned(assetTransfer({ amount: 0n }))]),
            ).toEqual({ isApprovable: false, reason: 'zero-amount' })
        })

        it('a fee one microAlgo over the allowance', () => {
            const transaction = payment({
                suggestedParams: suggestedParams({ fee: FEE_ALLOWANCE + 1n }),
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'high-fee',
            })
        })

        it('a tiny send that hides a 100 ALGO fee', () => {
            const transaction = payment({
                amount: 1n,
                suggestedParams: suggestedParams({ fee: 100_000_000n }),
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'high-fee',
            })
        })

        it('an asset transfer with a fee over the allowance', () => {
            const transaction = assetTransfer({
                suggestedParams: suggestedParams({ fee: FEE_ALLOWANCE + 1n }),
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'high-fee',
            })
        })

        it('an opt-out', () => {
            const transaction = assetTransfer({
                receiver: SENDER,
                amount: 0n,
                closeRemainderTo: OTHER,
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'close',
            })
        })

        it('an asset transfer of asset 0, which reads as the native asset', () => {
            // The make* helpers reject asset 0, but a decoded axfer with no
            // asset id reads as one.
            const transaction = new Transaction({
                type: TransactionType.axfer,
                sender: Address.fromString(SENDER),
                suggestedParams: suggestedParams(),
                assetTransferParams: {
                    assetIndex: 0,
                    amount: 12_500_000n,
                    receiver: Address.fromString(RECEIVER),
                },
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'unsupported-type',
            })
        })

        it('an app call', () => {
            const transaction = makeApplicationNoOpTxnFromObject({
                sender: SENDER,
                appIndex: 1234,
                suggestedParams: suggestedParams(),
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'unsupported-type',
            })
        })

        it.each([
            [
                'a key registration',
                () =>
                    makeKeyRegistrationTxnWithSuggestedParamsFromObject({
                        sender: SENDER,
                        nonParticipation: true,
                        suggestedParams: suggestedParams(),
                    }),
            ],
            [
                'an asset config',
                () =>
                    makeAssetConfigTxnWithSuggestedParamsFromObject({
                        sender: SENDER,
                        assetIndex: 31_566_704,
                        manager: SENDER,
                        reserve: undefined,
                        freeze: undefined,
                        clawback: undefined,
                        strictEmptyAddressChecking: false,
                        suggestedParams: suggestedParams(),
                    }),
            ],
            [
                'an asset freeze',
                () =>
                    makeAssetFreezeTxnWithSuggestedParamsFromObject({
                        sender: SENDER,
                        assetIndex: 31_566_704,
                        freezeTarget: OTHER,
                        frozen: true,
                        suggestedParams: suggestedParams(),
                    }),
            ],
        ])('%s', (_name, build) => {
            expect(approvalOf([unsigned(build())])).toEqual({
                isApprovable: false,
                reason: 'unsupported-type',
            })
        })

        it('a transaction for another network', () => {
            const transaction = payment({
                suggestedParams: suggestedParams({
                    genesisHash: new Uint8Array(32).fill(7),
                }),
            })

            expect(approvalOf([unsigned(transaction)])).toEqual({
                isApprovable: false,
                reason: 'unreadable',
            })
        })

        it('a transaction scoped to another chain', () => {
            const foreign: UnsignedTransaction = {
                ...unsigned(payment()),
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
            }

            expect(approvalOf([foreign])).toEqual({
                isApprovable: false,
                reason: 'unreadable',
            })
        })

        it('a payload that is not an Algorand transaction', () => {
            const foreign: UnsignedTransaction = {
                ...unsigned(payment()),
                payload: { transaction: 'not a transaction' },
            }

            expect(approvalOf([foreign])).toEqual({
                isApprovable: false,
                reason: 'unreadable',
            })
        })

        it('an unreadable member before judging the group', () => {
            const foreign: UnsignedTransaction = {
                ...unsigned(payment()),
                payload: null,
            }

            expect(approvalOf([unsigned(payment()), foreign])).toEqual({
                isApprovable: false,
                reason: 'unreadable',
            })
        })
    })
})
