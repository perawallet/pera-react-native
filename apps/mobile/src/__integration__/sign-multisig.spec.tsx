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

// Phase 2 — multisig signing through the review UI. An external (WalletConnect)
// transaction whose signer is a multisig account the wallet holds a local
// participant of: confirm → the multisig strategy signs the participant → the
// propose transport POSTs the sign request to the joint-accounts backend.

import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { http, HttpResponse } from 'msw'
import { Notifier } from 'react-native-notifier'

import { server } from '@test-utils/msw-server'
import { act, render } from '@test-utils/render'
import { resetTestKeystore } from '@test-utils/algorand-keystore-test'
import {
    resetTestDatabase,
    seedAlgoAsset,
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import {
    buildPaymentTransaction,
    buildTransactionSignRequest,
    renderSignReview,
    screen,
    waitFor,
    REVIEW_RECEIVER_ADDRESS,
    REVIEW_SIGNER_ADDRESS,
    seedAlgo25Signer,
    drainPendingSignRequests,
} from '@test-utils/signing-review'
import {
    useAccountsStore,
    type MultiSigAccount,
} from '@perawallet/wallet-core-accounts'
import { mockAlgodAccountInformation } from '@perawallet/wallet-core-chain-algorand/test-handlers'
import { encodeTransactionRaw } from '@perawallet/wallet-core-chain-algorand/blockchain'
import { generateMultisigAddress } from '@perawallet/wallet-core-chain-algorand/multisig'
import {
    encodeToBase64,
    setDeviceSecretProvider,
} from '@perawallet/wallet-core-shared'
import { useMultisigSignRequestDecline } from '@modules/multisig/hooks/useMultisigSignRequestDecline'
import { buildMultisigCosignRequest } from '@modules/multisig/utils/buildMultisigCosignRequest'
import {
    clearRegistrationQueuesForTests,
    forgetDeviceSecret,
    readDeviceSecretHeader,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'

// The multisig account's address is the transaction sender; the seeded Algo25
// signer is its (only) participant, so the wallet can sign for it.
const MSIG_ADDRESS = REVIEW_RECEIVER_ADDRESS

const multisigAccount: MultiSigAccount = {
    id: 'msig-signable',
    custody: { kind: 'multisig' },
    chains: {
        algorand: {
            address: MSIG_ADDRESS,
            native: {
                family: 'algorand',
                multisig: {
                    threshold: 1,
                    addresses: [REVIEW_SIGNER_ADDRESS],
                    version: 1,
                },
            },
        },
    },
    name: 'Shared',
}

// A schema-valid joint-accounts propose response (signRequestResponseSchema).
const proposeResponse = {
    id: 'sign-request-1',
    status: 'pending',
    type: 'sync',
    creation_datetime: '2026-01-01T00:00:00Z',
    expected_expire_datetime: '2026-01-02T00:00:00Z',
    fail_reason_display: null,
    joint_account: {
        custom_id: 'msig-custom-1',
        creation_datetime: '2026-01-01T00:00:00Z',
        address: MSIG_ADDRESS,
        version: 1,
        threshold: 1,
        participant_addresses: [REVIEW_SIGNER_ADDRESS],
    },
    transaction_lists: [
        {
            id: 'tx-list-1',
            raw_transactions: ['AQID'],
            first_valid_block: 1000,
            last_valid_block: 2000,
            expected_expire_datetime: '2026-01-02T00:00:00Z',
            responses: [{ address: REVIEW_SIGNER_ADDRESS, response: 'signed' }],
        },
    ],
    proposer_address: REVIEW_SIGNER_ADDRESS,
}

const buildCosign = (
    joint: string,
): Parameters<typeof buildMultisigCosignRequest>[0] => {
    const raw = encodeToBase64(
        encodeTransactionRaw(buildPaymentTransaction({ sender: joint })),
    )
    return {
        signRequest: {
            id: 'sign-request-1',
            status: 'pending',
            type: 'async',
            createdAt: new Date('2026-01-01T00:00:00Z'),
            expectedExpireDatetime: new Date('2026-01-02T00:00:00Z'),
            failReasonDisplay: null,
            proposerAddress: null,
            multisigAccount: {
                customId: 'msig-custom-1',
                createdAt: new Date('2026-01-01T00:00:00Z'),
                address: joint,
                version: 1,
                threshold: 1,
                participantAddresses: [REVIEW_SIGNER_ADDRESS],
            },
            transactionLists: [
                {
                    id: 'tx-list-1',
                    rawTransactions: [raw],
                    firstValidBlock: 1000,
                    lastValidBlock: 2000,
                    expectedExpireDatetime: new Date('2026-01-02T00:00:00Z'),
                    responses: [],
                },
            ],
        },
        signerAddress: REVIEW_SIGNER_ADDRESS,
        scope: {
            chainId: ALGORAND_CHAIN_ID,
            networkId: 'mainnet',
        } as const,
        localAccounts: useAccountsStore.getState().accounts,
    }
}

describe('Flow: multisig signing review (propose)', () => {
    beforeAll(async () => {
        await setupTestDatabase()
    })
    afterAll(async () => {
        await teardownTestDatabase()
    })

    beforeEach(async () => {
        drainPendingSignRequests()
        await resetTestDatabase()
        await seedAlgoAsset('mainnet')
        resetTestKeystore()
        // The review sheet renders the sender's balance; with no chain-state row in
        // the fresh DB, useAccountBalancesQuery self-heals with a background
        // algod account read. Unhandled, that request escapes to the live node
        // and its logging races vitest's worker teardown ("Closing rpc while
        // onUserConsoleLog was pending"), failing CI.
        server.use(
            mockAlgodAccountInformation({
                address: MSIG_ADDRESS,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
            http.get('*/v1/accounts/:address/transactions/', () =>
                HttpResponse.json({ next: null, previous: null, results: [] }),
            ),
        )
        useAccountsStore.getState().setAccounts([])
        // The propose transport requires a registered device id before it
        // creates the backend sign-request (handoff precondition).
        useDeviceStore.getState().resetState()
        useDeviceStore.getState().setDeviceID('live', 'test-device-id')
        useDeviceStore.getState().setDeviceID('developer', 'test-device-id')
        // Seed the participant's key, then register both it and the multisig
        // account so the wallet can sign for the multisig.
        await seedAlgo25Signer()
        useAccountsStore
            .getState()
            .setAccounts([
                ...useAccountsStore.getState().accounts,
                multisigAccount,
            ])
    })

    it('proposes the sign request to the backend when the user confirms a multisig dApp transaction', async () => {
        const proposeSpy = vi.fn(() =>
            HttpResponse.json(proposeResponse, { status: 200 }),
        )
        server.use(http.post('*/v1/joint-accounts/sign-requests/', proposeSpy))

        const { request, reject } = buildTransactionSignRequest({
            txs: [buildPaymentTransaction({ sender: MSIG_ADDRESS })],
        })

        const { confirm } = renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('signing-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )

        confirm()

        // The participant's signature is proposed to the joint-accounts
        // backend.
        await waitFor(
            () => {
                expect(proposeSpy).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
        expect(reject).not.toHaveBeenCalled()
    })

    describe('while device proofs are on', () => {
        const DEVICE = '990001'
        const sent: string[] = []

        const serve = (result: string) =>
            server.use(
                http.post(
                    `*/api/v4/devices/${DEVICE}/key-proofs/challenge/`,
                    async ({ request }) => {
                        sent.push('challenge')
                        const { keys } = (await request.json()) as {
                            keys: object[]
                        }
                        return HttpResponse.json({
                            nonce: 'ab'.repeat(32),
                            missing: keys,
                        })
                    },
                ),
                http.post(
                    `*/api/v4/devices/${DEVICE}/key-proofs/`,
                    async ({ request }) => {
                        const { proofs } = (await request.json()) as {
                            proofs: { chain: string; address: string }[]
                        }
                        sent.push(
                            `proof of ${proofs.map(each => each.address)}`,
                        )
                        return HttpResponse.json({
                            results: proofs.map(({ chain, address }) => ({
                                chain,
                                address,
                                result,
                            })),
                        })
                    },
                ),
                http.post('*/v1/joint-accounts/sign-requests/', () => {
                    sent.push('propose')
                    return HttpResponse.json(proposeResponse)
                }),
            )

        const confirmJointSend = async () => {
            const review = buildTransactionSignRequest({
                txs: [buildPaymentTransaction({ sender: MSIG_ADDRESS })],
            })
            const { confirm } = renderSignReview(review.request)
            await waitFor(
                () =>
                    expect(
                        screen.getByTestId('signing-confirm-slide'),
                    ).toBeTruthy(),
                { timeout: 10_000 },
            )
            confirm()
            return { ...review, confirm }
        }

        beforeEach(() => {
            sent.length = 0
            vi.mocked(Notifier.showNotification).mockClear()
            clearRegistrationQueuesForTests()
            setDeviceSecretProvider(readDeviceSecretHeader)
            useDeviceStore.getState().setDeviceID('live', DEVICE)
            useRemoteConfigStore
                .getState()
                .setConfigOverride('enable_device_proofs', true)
        })

        afterEach(async () => {
            await forgetDeviceSecret('live')
            useRemoteConfigStore
                .getState()
                .setConfigOverride('enable_device_proofs', false)
        })

        it('proves the proposer on the spot, then proposes', async () => {
            serve('proven')
            const { reject, error } = await confirmJointSend()

            await waitFor(() => expect(sent).toContain('propose'), {
                timeout: 10_000,
            })
            expect(sent).toEqual([
                'challenge',
                `proof of ${REVIEW_SIGNER_ADDRESS}`,
                'propose',
            ])
            expect(reject).not.toHaveBeenCalled()
            expect(error).not.toHaveBeenCalled()
        })

        it('answers the dApp and proposes nothing when the server refuses the key', async () => {
            serve('key_held_in_app')
            const { approve, error } = await confirmJointSend()

            await waitFor(
                () =>
                    expect(error).toHaveBeenCalledWith(
                        expect.objectContaining({
                            name: 'DeviceProofError',
                            reason: 'refused',
                        }),
                    ),
                { timeout: 10_000 },
            )
            expect(sent).not.toContain('propose')
            expect(approve).not.toHaveBeenCalled()
        })

        it('keeps the review open when the answer is unclear, and proposes on a retry', async () => {
            serve('proven')
            server.use(
                http.post(
                    `*/api/v4/devices/${DEVICE}/key-proofs/challenge/`,
                    () => {
                        sent.push('fault')
                        return HttpResponse.json({}, { status: 404 })
                    },
                    { once: true },
                ),
            )
            const { confirm, error } = await confirmJointSend()

            await waitFor(
                () =>
                    expect(Notifier.showNotification).toHaveBeenCalledWith(
                        expect.objectContaining({
                            title: 'errors.device_proof.title',
                        }),
                    ),
                { timeout: 10_000 },
            )
            expect(sent).toEqual(['fault'])
            expect(error).not.toHaveBeenCalled()
            expect(screen.getByTestId('signing-confirm-slide')).toBeTruthy()

            confirm()
            await waitFor(() => expect(sent).toContain('propose'), {
                timeout: 10_000,
            })
        })

        // The app holds no proof of a Ledger key, and only the server knows
        // whether it asks for one.
        it.each(['decline', 'cancel'] as const)(
            'sends the %s of a Ledger account without a proof',
            async mode => {
                serve('proven')
                const [signer] = useAccountsStore.getState().accounts
                useAccountsStore.getState().setAccounts([
                    {
                        ...signer,
                        custody: {
                            kind: 'hardware',
                            device: {
                                manufacturer: 'ledger',
                                deviceId: 'device-1',
                                deviceName: 'Nano X',
                                transportType: 'ble',
                            },
                            accountIndex: 0,
                        },
                    },
                    multisigAccount,
                ])
                const joint = generateMultisigAddress(1, 1, [
                    REVIEW_SIGNER_ADDRESS,
                ])
                const request = buildCosign(joint)
                const response = {
                    ...proposeResponse,
                    joint_account: {
                        ...proposeResponse.joint_account,
                        address: joint,
                    },
                }
                const answer = vi.fn()
                server.use(
                    http.post(
                        '*/v1/joint-accounts/sign-requests/sign-request-1/responses/',
                        async ({ request }) => {
                            answer(await request.json())
                            return HttpResponse.json(response)
                        },
                    ),
                )
                const params: Parameters<
                    typeof useMultisigSignRequestDecline
                >[0] =
                    mode === 'decline'
                        ? {
                              mode,
                              request: buildMultisigCosignRequest(request),
                              signerAddress: REVIEW_SIGNER_ADDRESS,
                          }
                        : {
                              mode,
                              chainId: ALGORAND_CHAIN_ID,
                              signRequest: {
                                  ...request.signRequest,
                                  proposerAddress: REVIEW_SIGNER_ADDRESS,
                              },
                          }
                let decline!: ReturnType<typeof useMultisigSignRequestDecline>
                const Probe = () => {
                    decline = useMultisigSignRequestDecline(params)
                    return null
                }
                render(<Probe />)
                expect(decline.canPerform).toBe(true)

                await act(() => decline.handleConfirm())

                expect(answer.mock.calls).toEqual([
                    [
                        [
                            expect.objectContaining({
                                address: REVIEW_SIGNER_ADDRESS,
                                response: 'declined',
                            }),
                        ],
                    ],
                ])
                expect(sent).toEqual([])
                expect(Notifier.showNotification).not.toHaveBeenCalled()
            },
        )
    })

    // Deferred propose (hardware-only proposer → local draft) is driven in
    // production by the multisig inbox with participant-specific wiring this
    // generic harness doesn't reproduce.

    it('adds the participant signature to the backend when the user confirms a cosign', async () => {
        const joint = generateMultisigAddress(1, 1, [REVIEW_SIGNER_ADDRESS])
        useAccountsStore.getState().setAccounts([
            ...useAccountsStore.getState().accounts,
            {
                ...multisigAccount,
                id: 'msig-joint',
                chains: {
                    algorand: {
                        ...multisigAccount.chains.algorand!,
                        address: joint,
                    },
                },
            },
        ])
        server.use(
            mockAlgodAccountInformation({
                address: joint,
                response: { amount: 5_000_000, 'min-balance': 100_000 },
            }),
        )
        const responsesSpy = vi.fn(() =>
            HttpResponse.json(
                {
                    ...proposeResponse,
                    joint_account: {
                        ...proposeResponse.joint_account,
                        address: joint,
                    },
                },
                { status: 200 },
            ),
        )
        server.use(
            http.post(
                '*/v1/joint-accounts/sign-requests/sign-request-1/responses/',
                responsesSpy,
            ),
        )
        const request = buildMultisigCosignRequest(buildCosign(joint))

        const { confirm } = renderSignReview(request)

        await waitFor(
            () => {
                expect(screen.getByTestId('signing-confirm-slide')).toBeTruthy()
            },
            { timeout: 10_000 },
        )
        confirm()

        await waitFor(
            () => {
                expect(responsesSpy).toHaveBeenCalled()
            },
            { timeout: 10_000 },
        )
    })
})
