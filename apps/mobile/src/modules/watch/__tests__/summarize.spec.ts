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

// @vitest-environment node

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    Address,
    encodeUnsignedTransaction,
    makeAssetTransferTxnWithSuggestedParamsFromObject,
    makePaymentTxnWithSuggestedParamsFromObject,
    multisigAddress,
    type Transaction,
} from 'algosdk'
import {
    useAccountChainStateStore,
    useAccountsStore,
    withMultisigParameters,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { algorandMultisigAdapter } from '@perawallet/wallet-core-chain-algorand/multisig'
import {
    toUnsignedAlgorandTransaction,
    withAlgorandAuthorizer,
} from '@perawallet/wallet-core-chain-algorand/signing'
import {
    getChainDescriptor,
    getSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import {
    multisigAdapterFor,
    multisigChainAdapters,
    type MultisigSignRequest,
    type SignRequestStatus,
    type SignerResponse,
} from '@perawallet/wallet-core-multisig'
import {
    decodeFromBase64,
    encodeToBase64,
    truncateMiddle,
} from '@perawallet/wallet-core-shared'
import {
    plannerChainAdapters,
    type SignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import {
    registerAlgorandAccountsAdapter,
    registerAlgorandAddressCodec,
    registerAlgorandMultisigAdapter,
    seedAuthority,
} from '@test-utils/algorandAccountsAdapter'
import {
    ETHEREUM_CHAIN_ID,
    registerEthereumChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { registerAlgorandPlannerAdapter } from '@test-utils/plannerChainAdapter'
import { requestDigest } from '../requests'
import {
    summarizeDappRequest,
    summarizeMultisigRequest,
    type SummaryContext,
} from '../summarize'

const mocks = vi.hoisted(() => ({
    resolveSignerCredential: vi.fn(),
    getAssetsByIds: vi.fn(),
    isRecipientClear: vi.fn(),
    isSiteClear: vi.fn(),
}))

// Real accounts, decoding and Algorand slot: the digest under test has to be
// the real transaction's id, read the way the phone reads it.
vi.mock(import('@perawallet/wallet-core-accounts'), async importOriginal => ({
    ...(await importOriginal()),
}))
vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', async () =>
    vi.importActual<object>(
        '@perawallet/wallet-core-chain-algorand/blockchain',
    ),
)
vi.mock('@perawallet/wallet-core-shared', async () => ({
    ...(await vi.importActual<object>('@perawallet/wallet-core-shared')),
}))
// The credential reads the keystore, which a unit spec doesn't hold.
vi.mock(import('@perawallet/wallet-core-signing'), async importOriginal => ({
    ...(await importOriginal()),
    resolveSignerCredential: mocks.resolveSignerCredential,
}))
vi.mock('../requestSafety', () => ({
    isRecipientClear: mocks.isRecipientClear,
    isSiteClear: mocks.isSiteClear,
}))
vi.mock('@perawallet/wallet-core-assets', () => ({
    getAssetsByIds: mocks.getAssetsByIds,
}))
vi.mock('@modules/chain-ui', async () => {
    const { approvalOf } = await vi.importActual<
        typeof import('@modules/algorand/watch/approvalOf')
    >('@modules/algorand/watch/approvalOf')
    return {
        chainUiFor: (family: string) =>
            family === 'algorand' ? { watch: { approvalOf } } : {},
    }
})
vi.mock('@modules/multisig', async () => {
    const { localCosignersOf } = await vi.importActual<
        typeof import('@modules/multisig/utils/localCosignersOf')
    >('@modules/multisig/utils/localCosignersOf')
    const { validateCosignRequest } = await vi.importActual<
        typeof import('@modules/multisig/utils/validateCosignRequest')
    >('@modules/multisig/utils/validateCosignRequest')
    return { localCosignersOf, validateCosignRequest }
})

const addressOf = (byte: number): string =>
    new Address(new Uint8Array(32).fill(byte)).toString()

const PARTICIPANT = addressOf(1)
const COSIGNER = addressOf(2)
const RECEIVER = addressOf(3)
const OTHER = addressOf(4)
const LEDGER = addressOf(5)
const MULTISIG_PARAMETERS = {
    version: 1,
    threshold: 2,
    addresses: [PARTICIPANT, COSIGNER],
}
const MULTISIG = multisigAddress({
    version: 1,
    threshold: 2,
    addrs: [PARTICIPANT, COSIGNER],
}).toString()

const scope = (): ChainScope => getSelectedScope('algorand')

const suggestedParams = () => {
    const { networkId } = scope()
    const network = getChainDescriptor('algorand').networks.find(
        candidate => candidate.id === networkId,
    )
    if (network?.nativeRef.kind !== 'algorand') {
        throw new Error(`No Algorand network ${networkId}`)
    }
    return {
        fee: 1000n,
        minFee: 1000n,
        flatFee: true,
        firstValid: 1000n,
        lastValid: 2000n,
        genesisID: network.nativeRef.genesisId,
        // Re-wrapped so it is the realm algosdk's Transaction validates against.
        genesisHash: new Uint8Array(
            decodeFromBase64(network.nativeRef.genesisHash),
        ),
    }
}

const payment = (sender: string): Transaction =>
    makePaymentTxnWithSuggestedParamsFromObject({
        sender,
        receiver: RECEIVER,
        amount: 2_500_000n,
        suggestedParams: suggestedParams(),
    })

const local = (address: string, name: string): WalletAccount => ({
    id: `local-${address}`,
    name,
    custody: { kind: 'local', seed: null },
    chains: { algorand: { address, keyPairId: `kp-${address}` } },
})

const watched = (address: string): WalletAccount => ({
    id: `watch-${address}`,
    name: 'Watched',
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

const ledger = (address: string): WalletAccount => ({
    id: `ledger-${address}`,
    name: address,
    custody: {
        kind: 'hardware',
        device: {
            manufacturer: 'ledger',
            deviceId: 'dev-1',
            deviceName: 'Ledger Nano X',
            transportType: 'ble',
        },
        accountIndex: 0,
    },
    chains: { algorand: { address } },
})

const joint = (): WalletAccount =>
    withMultisigParameters(
        {
            id: 'joint',
            name: 'Team Treasury',
            custody: { kind: 'multisig' },
            chains: { algorand: { address: MULTISIG } },
        },
        'algorand',
        MULTISIG_PARAMETERS,
    )

const signRequestOf = (
    transaction: Transaction,
    {
        status = 'pending',
        responses = [],
        address = MULTISIG,
    }: {
        status?: SignRequestStatus
        responses?: SignerResponse[]
        address?: string
    } = {},
): MultisigSignRequest => ({
    id: '1',
    status,
    type: 'async',
    createdAt: new Date(3000),
    expectedExpireDatetime: new Date(9000),
    failReasonDisplay: null,
    proposerAddress: null,
    multisigAccount: {
        customId: 'm-1',
        createdAt: new Date(1000),
        address,
        version: 1,
        threshold: 2,
        participantAddresses: [PARTICIPANT, COSIGNER],
    },
    transactionLists: [
        {
            id: 'tl-1',
            rawTransactions: [
                encodeToBase64(encodeUnsignedTransaction(transaction)),
            ],
            firstValidBlock: 1000,
            lastValidBlock: 2000,
            expectedExpireDatetime: new Date(9000),
            responses,
        },
    ],
})

const dappRequestOf = (
    transaction: Transaction,
    overrides: Partial<UnsignedTransactionSignRequest> = {},
): UnsignedTransactionSignRequest => ({
    id: 'r-1',
    type: 'transactions',
    transport: 'callback',
    sourceType: 'walletconnect',
    sourceMetadata: { name: 'Example Swap' },
    txs: [toUnsignedAlgorandTransaction(transaction, scope())],
    ...overrides,
})

const contextOf = (
    accounts: WalletAccount[],
    isPrivacyMode = false,
): SummaryContext => ({
    accounts,
    contacts: [],
    fallbackMultisigChainId: 'algorand',
    strings: {
        sharedAccountRequest: 'Shared account request',
        dappRequest: 'dApp request',
    },
    locale: 'en',
    isPrivacyMode,
})

const PRIVATE_FIELDS = {
    accountName: null,
    dappName: null,
    sharedAccountAddress: null,
    amount: null,
    approval: null,
}

describe('summarize', () => {
    beforeEach(() => {
        useAccountChainStateStore.getState().resetState()
        registerAlgorandAccountsAdapter()
        registerAlgorandAddressCodec()
        registerAlgorandMultisigAdapter()
        registerAlgorandPlannerAdapter()
        mocks.resolveSignerCredential.mockReset()
        mocks.resolveSignerCredential.mockImplementation(
            (account: WalletAccount) => ({
                custody: account.custody.kind,
                scheme: 'ed25519',
            }),
        )
        mocks.getAssetsByIds.mockReset()
        mocks.getAssetsByIds.mockResolvedValue([])
        mocks.isRecipientClear.mockReset().mockResolvedValue(true)
        mocks.isSiteClear.mockReset().mockResolvedValue(true)
    })

    afterEach(() => {
        plannerChainAdapters.reset()
        useAccountsStore.setState({ accounts: [] })
    })

    describe('summarizeMultisigRequest', () => {
        it('summarizes an actionable multisig payment with a digest', async () => {
            const transaction = payment(MULTISIG)

            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequestOf(transaction),
            )

            expect(summary).toEqual({
                id: 'multisig:1',
                source: 'multisig',
                createdAt: 3000,
                title: 'Shared account request',
                accountName: 'Team Treasury',
                dappName: null,
                sharedAccountAddress: MULTISIG,
                amount: '2.5 ALGO',
                approval: {
                    digest: requestDigest('multisig:1', [
                        transaction.txID(),
                        MULTISIG,
                    ]),
                    fromName: 'Team Treasury',
                    fromAddress: truncateMiddle(MULTISIG),
                    toName: null,
                    toAddress: truncateMiddle(RECEIVER),
                    fee: '0.001 ALGO',
                },
            })
        })

        it("returns null when this device's participant already signed", async () => {
            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequestOf(payment(MULTISIG), {
                    responses: [{ address: PARTICIPANT, response: 'signed' }],
                }),
            )

            expect(summary).toBeNull()
        })

        it('returns null for an expired request', async () => {
            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequestOf(payment(MULTISIG), { status: 'expired' }),
            )

            expect(summary).toBeNull()
        })

        it('gives no approval while a Ledger participant still has to sign', async () => {
            const summary = await summarizeMultisigRequest(
                contextOf([
                    joint(),
                    local(PARTICIPANT, 'Alice'),
                    ledger(COSIGNER),
                ]),
                signRequestOf(payment(MULTISIG)),
            )

            expect(summary?.approval).toBeNull()
            expect(summary?.amount).toBe('2.5 ALGO')
        })

        it('gives no approval when a local participant signs with another scheme', async () => {
            mocks.resolveSignerCredential.mockReturnValue({
                custody: 'local',
                scheme: 'falcon-1024',
            })

            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequestOf(payment(MULTISIG)),
            )

            expect(summary?.approval).toBeNull()
        })

        // A request whose joint address isn't its participants' would have a
        // participant's cosignature authorize their own account's payment.
        it('gives no approval for a request the cosign builder refuses', async () => {
            const summary = await summarizeMultisigRequest(
                contextOf([local(PARTICIPANT, 'Alice')]),
                signRequestOf(payment(PARTICIPANT), { address: PARTICIPANT }),
            )

            expect(summary?.id).toBe('multisig:1')
            expect(summary?.approval).toBeNull()
        })

        it('gives no approval when the joint account does not sign the payload', async () => {
            multisigChainAdapters.reset()
            multisigChainAdapters.register({
                ...algorandMultisigAdapter,
                // Drops the participants, as a decoder that lost them would.
                decodeTransaction: (bytes, scope) =>
                    algorandMultisigAdapter.decodeTransaction(bytes, scope),
            })

            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequestOf(payment(MULTISIG)),
            )

            expect(summary?.approval).toBeNull()
            expect(summary?.amount).toBe('2.5 ALGO')
        })

        it('keeps only the title and time in privacy mode', async () => {
            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')], true),
                signRequestOf(payment(MULTISIG)),
            )

            expect(summary).toEqual({
                id: 'multisig:1',
                source: 'multisig',
                createdAt: 3000,
                title: 'Shared account request',
                ...PRIVATE_FIELDS,
            })
        })

        it('gives no approval for an undecodable transaction', async () => {
            const signRequest = signRequestOf(payment(MULTISIG))
            signRequest.transactionLists[0]!.rawTransactions = ['AAAA']

            const summary = await summarizeMultisigRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                signRequest,
            )

            expect(summary?.approval).toBeNull()
            expect(summary?.amount).toBeNull()
        })
    })

    describe('summarizeDappRequest', () => {
        it('summarizes a payment from a local account', async () => {
            const transaction = payment(PARTICIPANT)

            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice')]),
                dappRequestOf(transaction),
                5000,
            )

            expect(summary).toEqual({
                id: 'dapp:r-1',
                source: 'dapp',
                createdAt: 5000,
                title: 'dApp request',
                accountName: 'Alice',
                dappName: 'Example Swap',
                sharedAccountAddress: null,
                amount: '2.5 ALGO',
                approval: {
                    digest: requestDigest('dapp:r-1', [
                        transaction.txID(),
                        PARTICIPANT,
                    ]),
                    fromName: 'Alice',
                    fromAddress: truncateMiddle(PARTICIPANT),
                    toName: null,
                    toAddress: truncateMiddle(RECEIVER),
                    fee: '0.001 ALGO',
                },
            })
        })

        it.each([
            ['site', mocks.isSiteClear],
            ['recipient', mocks.isRecipientClear],
        ])(
            'gives no approval when the phone would warn about the %s',
            async (_, check) => {
                check.mockResolvedValue(false)

                const summary = await summarizeDappRequest(
                    contextOf([local(PARTICIPANT, 'Alice')]),
                    dappRequestOf(payment(PARTICIPANT)),
                    5000,
                )

                expect(summary.amount).toBe('2.5 ALGO')
                expect(summary.approval).toBeNull()
            },
        )

        it('formats an asset transfer with the asset record', async () => {
            mocks.getAssetsByIds.mockResolvedValue([
                {
                    assetId: '31566704',
                    name: 'USD Coin',
                    unitName: 'USDC',
                    decimals: 6,
                },
            ])
            const transaction =
                makeAssetTransferTxnWithSuggestedParamsFromObject({
                    sender: PARTICIPANT,
                    receiver: RECEIVER,
                    assetIndex: 31_566_704,
                    amount: 12_500_000n,
                    suggestedParams: suggestedParams(),
                })

            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice')]),
                dappRequestOf(transaction),
                5000,
            )

            expect(mocks.getAssetsByIds).toHaveBeenCalledWith({
                assetIds: ['31566704'],
                scope: scope(),
            })
            expect(summary.amount).toBe('12.5 USDC')
            expect(summary.approval).not.toBeNull()
        })

        // The fingerprint covers what is signed, not who signs it.
        it('gives no approval when the request names its own signer', async () => {
            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice'), local(OTHER, 'Bob')]),
                dappRequestOf(payment(PARTICIPANT), {
                    chainData: plannerChainAdapters
                        .get('algorand')
                        .signRequestChainData({
                            signerOverrides: new Map([[0, OTHER]]),
                        }),
                }),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(summary.amount).toBe('2.5 ALGO')
        })

        it('gives no approval when the sender is not held', async () => {
            const summary = await summarizeDappRequest(
                contextOf([local(OTHER, 'Bob')]),
                dappRequestOf(payment(PARTICIPANT)),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(summary.accountName).toBeNull()
        })

        it('gives no approval when the sender signs on a Ledger', async () => {
            const summary = await summarizeDappRequest(
                contextOf([ledger(PARTICIPANT)]),
                dappRequestOf(payment(PARTICIPANT)),
                5000,
            )

            expect(summary.approval).toBeNull()
        })

        it("gives no approval when the payload's signer is not the one the wallet resolves", async () => {
            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice'), local(OTHER, 'Bob')]),
                dappRequestOf(payment(PARTICIPANT), {
                    txs: [
                        withAlgorandAuthorizer(
                            toUnsignedAlgorandTransaction(
                                payment(PARTICIPANT),
                                scope(),
                            ),
                            OTHER,
                        ),
                    ],
                }),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(summary.amount).toBe('2.5 ALGO')
        })

        it('gives no approval for a transaction a multisig signs', async () => {
            // Even with every key reading as a local ed25519 one.
            mocks.resolveSignerCredential.mockReturnValue({
                custody: 'local',
                scheme: 'ed25519',
            })
            const transaction = payment(MULTISIG)

            const summary = await summarizeDappRequest(
                contextOf([joint(), local(PARTICIPANT, 'Alice')]),
                dappRequestOf(transaction, {
                    txs: [
                        multisigAdapterFor(scope()).decodeTransaction(
                            encodeUnsignedTransaction(transaction),
                            scope(),
                            MULTISIG_PARAMETERS,
                        ),
                    ],
                }),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(summary.amount).toBe('2.5 ALGO')
        })

        it('gives no approval when the sender is rekeyed to a Ledger', async () => {
            const sender = local(PARTICIPANT, 'Alice')
            const signer = ledger(LEDGER)
            useAccountsStore.setState({ accounts: [sender, signer] })
            seedAuthority(PARTICIPANT, LEDGER)

            const summary = await summarizeDappRequest(
                contextOf([sender, signer]),
                dappRequestOf(payment(PARTICIPANT)),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(mocks.resolveSignerCredential).toHaveBeenCalledWith(
                signer,
                'algorand',
            )
        })

        it('gives no approval when the sender is a watch account', async () => {
            const summary = await summarizeDappRequest(
                contextOf([watched(PARTICIPANT)]),
                dappRequestOf(payment(PARTICIPANT)),
                5000,
            )

            expect(summary.approval).toBeNull()
            expect(summary.accountName).toBe('Watched')
        })

        it('gives no approval on a chain with no watch slot', async () => {
            registerEthereumChain()
            const request: SignRequest = {
                id: 'r-3',
                type: 'transactions',
                transport: 'callback',
                sourceType: 'walletconnect',
                sourceMetadata: { name: 'Example Swap' },
                txs: [
                    {
                        ...toUnsignedAlgorandTransaction(
                            payment(PARTICIPANT),
                            scope(),
                        ),
                        scope: {
                            chainId: ETHEREUM_CHAIN_ID,
                            networkId: 'mainnet',
                        },
                    },
                ],
            }

            try {
                const summary = await summarizeDappRequest(
                    contextOf([local(PARTICIPANT, 'Alice')]),
                    request,
                    5000,
                )

                expect(summary.approval).toBeNull()
                expect(summary.amount).toBeNull()
            } finally {
                restoreAlgorandOnlyChains()
            }
        })

        it('keeps only the title and time in privacy mode', async () => {
            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice')], true),
                dappRequestOf(payment(PARTICIPANT)),
                5000,
            )

            expect(summary).toEqual({
                id: 'dapp:r-1',
                source: 'dapp',
                createdAt: 5000,
                title: 'dApp request',
                ...PRIVATE_FIELDS,
            })
        })

        it('gives a data-signing dApp request no approval', async () => {
            const request: SignRequest = {
                id: 'r-2',
                type: 'arbitrary-data',
                transport: 'callback',
                chainId: 'algorand',
                sourceType: 'walletconnect',
                sourceMetadata: { name: 'Example Swap' },
                data: [{ signer: PARTICIPANT, data: 'aGVsbG8=' }],
            }

            const summary = await summarizeDappRequest(
                contextOf([local(PARTICIPANT, 'Alice')]),
                request,
                5000,
            )

            expect(summary).toEqual({
                id: 'dapp:r-2',
                source: 'dapp',
                createdAt: 5000,
                title: 'dApp request',
                accountName: null,
                dappName: 'Example Swap',
                sharedAccountAddress: null,
                amount: null,
                approval: null,
            })
        })
    })
})
