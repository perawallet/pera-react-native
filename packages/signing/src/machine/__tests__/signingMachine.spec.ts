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

import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest'
import { registerAlgorandRulesAs } from '../../__tests__/registerAlgorandAccounts'
import { createActor, fromPromise, waitFor, setup } from 'xstate'
import { Address } from 'algosdk'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { AppError } from '@perawallet/wallet-core-shared'
import { config } from '@perawallet/wallet-core-config'
import { registerFakeBroadcaster } from '../../__tests__/fakeBroadcaster'
import {
    asUnsignedAlgorandTransaction,
    fakeAlgorandTransactionPlanner,
    makeTestAddress,
    makeTestPaymentTx,
    makeUnsignedTransaction,
    registerFakeTransactionPlanner,
} from '../../__tests__/transactions'
import { registerFakeLocalKeySignerAdapter } from '../../__tests__/fakeLocalKeySignerAdapter'
import { SIGNING_KEY_DOMAIN } from '../../constants'
import {
    fakeReviewerAdapter,
    registerFakeReviewerAdapter,
} from '../../__tests__/fakeReviewerAdapter'
import { reviewerChainAdapters } from '../../chain-adapter'
import { signingMachine } from '../signingMachine'
import { analyzerActor } from '../actors/analyzerActor'
import {
    GenesisHashMismatchError,
    DeviceProofError,
    ReviewRequiredError,
    SigningError,
    SubmissionError,
} from '../../pipeline/errors'
import type { SigningMachineInput } from '../context'
import {
    algo25Account,
    ledgerAccount,
    multisigAccount,
    quantumAccount,
} from '../../__tests__/accounts'
import type {
    SignableAnalysis,
    SigningResult,
    TransportResult,
} from '../../pipeline/types'
import type { TransactionSignRequest } from '../../models'
import { TEST_SIGNING_SCHEMES } from '@perawallet/wallet-core-chain-contract/testing'

const MOCK_ADDRESS =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

const mockAlgo25Account = algo25Account(MOCK_ADDRESS, { keyPairId: 'key-1' })

// Only what the fake Algorand planner and planner adapter read off the payload.
const mockAlgorandTx = (sender: string) =>
    asUnsignedAlgorandTransaction({
        sender: { toString: () => sender },
        fee: 1000n,
        type: 'pay',
        bytesToSign: () => new Uint8Array(),
    } as never)

const mockTx = mockAlgorandTx(MOCK_ADDRESS)

const mockRequest: TransactionSignRequest = {
    id: 'req-1',
    type: 'transactions',
    transport: 'network',
    txs: [mockTx],
}

const mockAnalysis: SignableAnalysis = {
    totalFees: 1000n,
    warnings: [],
    signableAddresses: [MOCK_ADDRESS],
    riskLevel: 'low',
}

const mockSigningResult: SigningResult = {
    signedData: { type: 'transactions', signed: [] },
    signers: [{ address: MOCK_ADDRESS }],
}

const mockTransportResult: TransportResult = {
    type: 'submitted',
    txIds: ['mock-tx-id'],
}

const mockDeps = {
    signTransactions: vi.fn(),
    signArbitraryData: vi.fn(),
    signAuthData: vi.fn(),
    encodeSignedTransactions: vi
        .fn()
        .mockReturnValue([new Uint8Array([1, 2, 3])]),
    algokit: {
        client: {
            algod: {
                sendRawTransaction: vi
                    .fn()
                    .mockResolvedValue({ txid: 'mock-tx-id' }),
            },
        },
    },
    proposeSignRequest: vi.fn(),
    addSignatures: vi.fn(),
    scope: { chainId: 'algorand', networkId: 'mainnet' },
}

const makeInput = (
    overrides?: Partial<SigningMachineInput>,
): SigningMachineInput => ({
    request: mockRequest,
    allAccounts: [mockAlgo25Account],
    ...mockDeps,
    ...overrides,
})

// Mocked machine (actors replaced for isolation)

const mockedMachine = signingMachine.provide({
    actors: {
        analyzerActor: fromPromise(async (): Promise<SignableAnalysis[]> => [
            mockAnalysis,
        ]),
        localKeySignerActor: fromPromise(async (): Promise<SigningResult[]> => [
            mockSigningResult,
        ]),
        multisigSignerActor: fromPromise(async (): Promise<SigningResult[]> => {
            throw new Error('multisig not implemented')
        }),
        transportActor: fromPromise(
            async (): Promise<TransportResult> => mockTransportResult,
        ),
    },
})

describe('signingMachine', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerFakeTransactionPlanner(fakeAlgorandTransactionPlanner())
    })

    it('reaches completed for a local-key account via algod', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_APPROVED' })

        const state = await waitFor(actor, s => s.matches('completed'))

        expect(state.context.transportResult).toEqual(mockTransportResult)
        expect(state.context.signingResults).toEqual([mockSigningResult])
        expect(state.context.analyses).toEqual([mockAnalysis])
        expect(state.context.error).toBeNull()
    })

    it('pauses at awaiting_user even for non-interactive transports — caller drives resume', async () => {
        // Post-PERA-XXXX the machine has no UI knowledge: every request
        // reaches `awaiting_user` and only resumes when the lifecycle
        // forwards an approval (instantly for non-interactive flows, after
        // the user slides to confirm for `INTERACTIVE_SOURCES`).
        const nonInteractiveRequest: TransactionSignRequest = {
            ...mockRequest,
            id: 'req-non-interactive',
            transport: 'callback',
            approve: vi.fn().mockResolvedValue(undefined),
        }

        const actor = createActor(mockedMachine, {
            input: makeInput({ request: nonInteractiveRequest }),
        })

        actor.start()

        const awaitingState = await waitFor(actor, s =>
            s.matches('awaiting_user'),
        )
        expect(awaitingState.matches('awaiting_user')).toBe(true)

        actor.send({ type: 'USER_APPROVED' })
        const completedState = await waitFor(actor, s => s.matches('completed'))
        expect(completedState.matches('completed')).toBe(true)
    })

    it('requires USER_APPROVED before signing — stays in awaiting_user', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        const awaitingState = await waitFor(actor, s =>
            s.matches('awaiting_user'),
        )
        expect(awaitingState.matches('awaiting_user')).toBe(true)
    })

    it('reaches rejected when USER_REJECTED is sent', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_REJECTED' })

        const state = await waitFor(actor, s => s.matches('rejected'))
        expect(state.matches('rejected')).toBe(true)
    })

    it('honors USER_REJECTED while still in validating (cancel during analyzer run)', async () => {
        // A dropped cancel would leave the actor alive and block the single-flight queue.
        const slowMachine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    () => new Promise<SignableAnalysis[]>(() => {}),
                ),
                localKeySignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => [mockSigningResult],
                ),
                multisigSignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => [],
                ),
                transportActor: fromPromise(
                    async (): Promise<TransportResult> => mockTransportResult,
                ),
            },
        })

        const actor = createActor(slowMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('validating'))
        actor.send({ type: 'USER_REJECTED' })

        const state = await waitFor(actor, s => s.matches('rejected'))
        expect(state.matches('rejected')).toBe(true)
    })

    it('reaches completed after USER_APPROVED', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_APPROVED' })

        const state = await waitFor(actor, s => s.matches('completed'))
        expect(state.matches('completed')).toBe(true)
    })

    it('goes to failed immediately when signer account is not found', async () => {
        const actor = createActor(mockedMachine, {
            input: makeInput({ allAccounts: [] }), // no matching account
        })
        actor.start()

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/no signable/i)
    })

    it('goes to failed when analyzer throws', async () => {
        const failingMachine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    async (): Promise<SignableAnalysis[]> => {
                        throw new Error('analyzer failure')
                    },
                ),
                localKeySignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => [mockSigningResult],
                ),
                multisigSignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => {
                        throw new Error('multisig not implemented')
                    },
                ),
                transportActor: fromPromise(
                    async (): Promise<TransportResult> => mockTransportResult,
                ),
            },
        })

        const actor = createActor(failingMachine, { input: makeInput() })
        actor.start()

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/analyzer failure/)
    })

    it('goes to failed when signer throws', async () => {
        const failingMachine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                ),
                localKeySignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => {
                        throw new Error('signing failure')
                    },
                ),
                multisigSignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => {
                        throw new Error('multisig not implemented')
                    },
                ),
                transportActor: fromPromise(
                    async (): Promise<TransportResult> => mockTransportResult,
                ),
            },
        })

        const actor = createActor(failingMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_APPROVED' })

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/signing failure/)
    })

    it('transitions to rejected (terminal) when USER_REJECTED is sent from failed state', async () => {
        // Red-green: before the fix, USER_REJECTED was not handled in `failed`
        // and the actor would remain alive, blocking the single-flight queue.
        const actor = createActor(mockedMachine, {
            input: makeInput({ allAccounts: [] }), // triggers immediate failed
        })
        actor.start()

        await waitFor(actor, s => s.matches('failed'))

        actor.send({ type: 'USER_REJECTED' })

        const state = await waitFor(actor, s => s.matches('rejected'))
        expect(state.matches('rejected')).toBe(true)
        expect(actor.getSnapshot().status).toBe('done')
    })

    it('goes to failed when transport throws', async () => {
        const failingMachine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                ),
                localKeySignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => [mockSigningResult],
                ),
                multisigSignerActor: fromPromise(
                    async (): Promise<SigningResult[]> => {
                        throw new Error('multisig not implemented')
                    },
                ),
                transportActor: fromPromise(
                    async (): Promise<TransportResult> => {
                        throw new Error('network error')
                    },
                ),
            },
        })

        const actor = createActor(failingMachine, { input: makeInput() })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_APPROVED' })

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/network error/)
    })

    it('resolves signerAddress and groupSigners in context', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        const state = await waitFor(actor, s => s.matches('awaiting_user'))
        expect(state.context.signerAddress).toBe(MOCK_ADDRESS)
        expect(state.context.groupSigners?.get(MOCK_ADDRESS)).toEqual({
            custody: 'local',
            scheme: TEST_SIGNING_SCHEMES.ed25519,
        })
    })

    it('stores analyses in context after validating', async () => {
        const actor = createActor(mockedMachine, { input: makeInput() })
        actor.start()

        const state = await waitFor(actor, s => s.matches('awaiting_user'))
        expect(state.context.analyses).toEqual([mockAnalysis])
    })

    it('uses signerOverrides to determine signer instead of tx.sender', async () => {
        // Simulates a WalletConnect request where the tx sender is a contract
        // but the actual signer (from ARC-0001 signers field) is the user
        const CONTRACT_ADDRESS =
            'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

        const contractTx = mockAlgorandTx(CONTRACT_ADDRESS)

        const requestWithOverride: TransactionSignRequest = {
            id: 'req-override',
            type: 'transactions',
            transport: 'callback',
            txs: [contractTx],
            chainData: {
                algorand: { signerOverrides: new Map([[0, MOCK_ADDRESS]]) },
            },
        }

        const actor = createActor(mockedMachine, {
            input: makeInput({ request: requestWithOverride }),
        })
        actor.start()

        const state = await waitFor(actor, s => s.matches('awaiting_user'))

        // signerAddress should be the override (user), not the contract sender
        expect(state.context.signerAddress).toBe(MOCK_ADDRESS)
        expect(
            state.context.groupSigners?.get(`${MOCK_ADDRESS}#signer`),
        ).toEqual({
            custody: 'local',
            scheme: TEST_SIGNING_SCHEMES.ed25519,
        })
        // The group should use the overridden address
        expect(state.context.signableGroups?.[0]?.signerAddress).toBe(
            MOCK_ADDRESS,
        )
    })

    it('filters out contract-sender transactions for external sources', async () => {
        const CONTRACT_ADDRESS =
            'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

        const contractTx = mockAlgorandTx(CONTRACT_ADDRESS)

        // External source (webview) sends mixed group: user tx + contract tx
        const mixedRequest: TransactionSignRequest = {
            id: 'req-mixed-external',
            type: 'transactions',
            transport: 'callback',
            sourceType: 'webview',
            txs: [mockTx, contractTx, mockTx],
        }

        const actor = createActor(mockedMachine, {
            input: makeInput({ request: mixedRequest }),
        })
        actor.start()

        const state = await waitFor(actor, s => s.matches('awaiting_user'))

        // Contract tx should be filtered out, only user txs remain
        expect(state.context.signableGroups).toHaveLength(1)
        expect(state.context.signableGroups?.[0]?.signerAddress).toBe(
            MOCK_ADDRESS,
        )
        // originalIndices should map to positions 0 and 2 (skipping 1)
        expect(state.context.signableGroups?.[0]?.originalIndices).toEqual([
            0, 2,
        ])
    })

    it('fails when all transactions have unknown senders for external sources', async () => {
        const CONTRACT_ADDRESS =
            'CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC'

        const contractTx = mockAlgorandTx(CONTRACT_ADDRESS)

        const allContractRequest: TransactionSignRequest = {
            id: 'req-all-contract',
            type: 'transactions',
            transport: 'callback',
            sourceType: 'webview',
            txs: [contractTx],
        }

        const actor = createActor(mockedMachine, {
            input: makeInput({ request: allContractRequest }),
        })
        actor.start()

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/no signable/i)
    })

    it('preserves error for unknown sender in local source requests', async () => {
        // Local sources should still throw — unknown sender is a bug
        const UNKNOWN_ADDRESS =
            'UUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUUU'

        const unknownTx = mockAlgorandTx(UNKNOWN_ADDRESS)

        const localRequest: TransactionSignRequest = {
            id: 'req-local-unknown',
            type: 'transactions',
            transport: 'network',
            // sourceType defaults to 'local' when absent
            txs: [unknownTx],
        }

        const actor = createActor(mockedMachine, {
            input: makeInput({ request: localRequest }),
        })
        actor.start()

        const state = await waitFor(actor, s => s.matches('failed'))
        expect(state.context.error?.message).toMatch(/no signable/i)
    })

    it('signs groups sequentially for a mixed local + multisig request', async () => {
        const MULTISIG_ADDRESS =
            'BBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'

        const mockMultisigAccount = multisigAccount(MULTISIG_ADDRESS)

        const mockTxFromMultisig = mockAlgorandTx(MULTISIG_ADDRESS)

        const mixedRequest: TransactionSignRequest = {
            id: 'req-mixed',
            type: 'transactions',
            transport: 'network',
            txs: [mockTx, mockTxFromMultisig],
        }

        const localKeyResult: SigningResult = {
            signedData: { type: 'transactions', signed: [] },
            signers: [{ address: MOCK_ADDRESS }],
            originalIndices: [0],
        }
        const multisigResult: SigningResult = {
            signedData: { type: 'transactions', signed: [] },
            signers: [{ address: MULTISIG_ADDRESS }],
            originalIndices: [1],
        }

        let capturedLocalKeyGroups: { signerAddress: string }[] = []
        let capturedMultisigGroups: { signerAddress: string }[] = []

        const mixedMachine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    async (): Promise<SignableAnalysis[]> => [
                        mockAnalysis,
                        mockAnalysis,
                    ],
                ),
                localKeySignerActor: fromPromise(
                    async ({ input }): Promise<SigningResult[]> => {
                        capturedLocalKeyGroups = (
                            input as { groups: { signerAddress: string }[] }
                        ).groups
                        return [localKeyResult]
                    },
                ),
                multisigSignerActor: fromPromise(
                    async ({ input }): Promise<SigningResult[]> => {
                        capturedMultisigGroups = (
                            input as { groups: { signerAddress: string }[] }
                        ).groups
                        return [multisigResult]
                    },
                ),
                transportActor: fromPromise(
                    async (): Promise<TransportResult> => mockTransportResult,
                ),
            },
        })

        const actor = createActor(mixedMachine, {
            input: makeInput({
                request: mixedRequest,
                allAccounts: [mockAlgo25Account, mockMultisigAccount],
            }),
        })
        actor.start()

        await waitFor(actor, s => s.matches('awaiting_user'))
        actor.send({ type: 'USER_APPROVED' })

        const state = await waitFor(actor, s => s.matches('completed'))

        // localKeySignerActor received only the local group
        expect(capturedLocalKeyGroups).toHaveLength(1)
        expect(capturedLocalKeyGroups[0]?.signerAddress).toBe(MOCK_ADDRESS)

        // multisigSignerActor received only the multisig group
        expect(capturedMultisigGroups).toHaveLength(1)
        expect(capturedMultisigGroups[0]?.signerAddress).toBe(MULTISIG_ADDRESS)

        // Both results accumulated
        expect(state.context.signingResults).toHaveLength(2)
        expect(state.context.signingResults).toEqual(
            expect.arrayContaining([localKeyResult, multisigResult]),
        )
        expect(state.context.completedCustodies).toEqual(
            expect.arrayContaining(['local', 'multisig']),
        )
    })

    describe('a joint request', () => {
        const JOINT = 'B'.repeat(58)
        const start = (
            ensureKeyProven: SigningMachineInput['ensureKeyProven'],
        ) => {
            const transport = vi.fn(
                async (): Promise<TransportResult> => mockTransportResult,
            )
            const actor = createActor(
                mockedMachine.provide({
                    actors: {
                        multisigSignerActor: fromPromise(
                            async ({ input }): Promise<SigningResult[]> => {
                                const { ensureKeyProven: check, scope } = input
                                await check?.(scope, MOCK_ADDRESS)
                                return [mockSigningResult]
                            },
                        ),
                        transportActor: fromPromise(transport),
                    },
                }),
                {
                    input: makeInput({
                        request: {
                            ...mockRequest,
                            txs: [mockAlgorandTx(JOINT)],
                        },
                        allAccounts: [multisigAccount(JOINT)],
                        ensureKeyProven,
                    }),
                },
            )
            actor.start()
            return { actor, transport }
        }

        it('hands the key check to the joint signer, and a retry runs it again', async () => {
            const error = new DeviceProofError('unavailable')
            const ensureKeyProven = vi
                .fn()
                .mockRejectedValueOnce(error)
                .mockResolvedValue(undefined)
            const { actor, transport } = start(ensureKeyProven)

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            const failed = await waitFor(actor, s => s.matches('failed'))
            expect(failed.context.error).toBe(error)
            expect(failed.context.signingResults ?? []).toEqual([])
            expect(transport).not.toHaveBeenCalled()

            actor.send({ type: 'RETRY' })
            await waitFor(
                actor,
                s => s.matches('completed') || s.matches('awaiting_user'),
            )
            if (actor.getSnapshot().matches('awaiting_user')) {
                actor.send({ type: 'USER_APPROVED' })
            }
            await waitFor(actor, s => s.matches('completed'))
            expect(ensureKeyProven.mock.calls).toEqual([
                [mockDeps.scope, MOCK_ADDRESS],
                [mockDeps.scope, MOCK_ADDRESS],
            ])
            expect(transport).toHaveBeenCalledTimes(1)
        })
    })

    describe('transporting timeout', () => {
        // A transportActor that never resolves — models a hung submit that
        // would otherwise pin the signing UI indefinitely. The machine-level
        // `after: { SUBMIT_TIMEOUT }` must fire and route to `failed`.
        const makeHangingTransportMachine = (submitTimeoutMs: number) =>
            signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    localKeySignerActor: fromPromise(
                        async (): Promise<SigningResult[]> => [
                            mockSigningResult,
                        ],
                    ),
                    multisigSignerActor: fromPromise(
                        async (): Promise<SigningResult[]> => {
                            throw new Error('multisig not implemented')
                        },
                    ),
                    transportActor: fromPromise(
                        () => new Promise<TransportResult>(() => {}),
                    ),
                },
                delays: { SUBMIT_TIMEOUT: submitTimeoutMs },
            })

        it('times out a hung transport and routes to failed, RETRY re-enters transporting', async () => {
            const broadcaster = registerFakeBroadcaster()
            const actor = createActor(makeHangingTransportMachine(50), {
                input: makeInput(),
            })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            await waitFor(actor, s => s.matches('transporting'))

            const failed = await waitFor(actor, s => s.matches('failed'), {
                timeout: 1000,
            })
            expect(failed.context.failedDuringState).toBe('transporting')
            expect(broadcaster.submitTimeoutError).toHaveBeenCalledWith(
                config.signingTransportTimeout,
            )
            expect(failed.context.error).toBe(
                vi.mocked(broadcaster.submitTimeoutError).mock.results[0].value,
            )

            // canRetryTransporting must hold → RETRY returns to transporting.
            actor.send({ type: 'RETRY' })
            const retried = await waitFor(
                actor,
                s => s.matches('transporting'),
                {
                    timeout: 1000,
                },
            )
            expect(retried.matches('transporting')).toBe(true)
        })

        // A transportActor backed by a caller-supplied mock — lets a test
        // assert on the exact input each invocation received.
        const makeTransportMachine = (
            transport: (input: unknown) => Promise<TransportResult>,
        ) =>
            signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    localKeySignerActor: fromPromise(
                        async (): Promise<SigningResult[]> => [
                            mockSigningResult,
                        ],
                    ),
                    multisigSignerActor: fromPromise(
                        async (): Promise<SigningResult[]> => {
                            throw new Error('multisig not implemented')
                        },
                    ),
                    transportActor: fromPromise(({ input }) =>
                        transport(input),
                    ),
                },
            })

        it('re-broadcasts the identical bytes when retrying an unknown-outcome submission', async () => {
            // Retry must re-POST, never rebuild: a rebuilt group gets a fresh
            // validity window and a new txid, which would double-spend if the
            // first attempt actually landed.
            const transport = vi
                .fn()
                .mockRejectedValueOnce(
                    new SubmissionError(
                        ['TXID'],
                        'unknown-outcome',
                        Object.assign(new Error('offline'), {
                            code: 'network_unavailable',
                        }),
                    ),
                )
                .mockResolvedValueOnce({ txIds: ['TXID'] })

            const actor = createActor(makeTransportMachine(transport), {
                input: makeInput(),
            })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            await waitFor(actor, s => s.matches('failed'), { timeout: 1000 })

            actor.send({ type: 'RETRY' })
            await waitFor(actor, s => s.matches('completed'), {
                timeout: 1000,
            })

            expect(transport).toHaveBeenCalledTimes(2)
            expect(transport.mock.calls[1]?.[0]).toEqual(
                transport.mock.calls[0]?.[0],
            )
        })

        it('sets a retryable network error when the transport times out', async () => {
            const actor = createActor(makeHangingTransportMachine(50), {
                input: makeInput(),
            })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            const failed = await waitFor(actor, s => s.matches('failed'), {
                timeout: 1000,
            })
            const error = failed.context.error
            expect(error).toBeInstanceOf(AppError)
            expect((error as AppError).metadata.retryable).toBe(true)
        })

        it('does not fire the timeout when the transport completes quickly', async () => {
            // Regression: the `after` timer must be cancelled on a normal
            // transport resolution — a fast submit reaches `completed`.
            const actor = createActor(mockedMachine, { input: makeInput() })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            const state = await waitFor(actor, s => s.matches('completed'), {
                timeout: 1000,
            })
            expect(state.context.error).toBeNull()
            expect(state.context.transportResult).toEqual(mockTransportResult)
        })
    })

    describe('hardware signer dispatch', () => {
        const HW_ADDRESS =
            'HHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHHH'

        const hwAccount = ledgerAccount(HW_ADDRESS)

        const hwTx = mockAlgorandTx(HW_ADDRESS)

        const hwRequest: TransactionSignRequest = {
            id: 'req-hw',
            type: 'transactions',
            transport: 'network',
            txs: [hwTx],
        }

        const hwResult: SigningResult = {
            signedData: { type: 'transactions', signed: [] },
            signers: [{ address: HW_ADDRESS }],
            originalIndices: [0],
        }

        const inputForHardware = (): SigningMachineInput =>
            makeInput({
                request: hwRequest,
                allAccounts: [hwAccount],
                hardwareWalletRegistry: {} as never,
            })

        // A controllable stand-in for hardwareSigningMachine that mirrors the
        // real child's state-value shape (active.{searching,awaiting_approval,
        // signing}). The test drives it event-by-event to simulate the real BLE
        // phase progression the device exhibits.
        const makeControllableHardwareChild = () =>
            setup({}).createMachine({
                id: 'mockHardwareChild',
                initial: 'active',
                states: {
                    active: {
                        initial: 'searching',
                        states: {
                            searching: {
                                on: { AWAITING_APPROVAL: 'awaiting_approval' },
                            },
                            awaiting_approval: {
                                on: { SIGNING_STARTED: 'signing' },
                            },
                            signing: {},
                        },
                    },
                },
            })

        type WithHardwareChild = {
            children: Record<
                string,
                {
                    send: (event: unknown) => void
                    getSnapshot: () => { value: unknown }
                }
            >
        }

        it('re-emits a parent snapshot when the hardware child transitions, so the overlay can update', async () => {
            const machine = signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    hardwareSigningMachine:
                        makeControllableHardwareChild() as never,
                    transportActor: fromPromise(
                        async (): Promise<TransportResult> =>
                            mockTransportResult,
                    ),
                },
            })

            const actor = createActor(machine, { input: inputForHardware() })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            // Wait until the hardware child has been invoked.
            await waitFor(actor, s =>
                Boolean(
                    (s as unknown as WithHardwareChild).children?.hardwareChild,
                ),
            )

            const child = (actor.getSnapshot() as unknown as WithHardwareChild)
                .children.hardwareChild

            // The parent stays in `signing.hardware` while the child advances
            // searching → awaiting_approval. XState v5 would NOT re-emit for
            // that child-only sub-state change on its own; the `onSnapshot`
            // nudge must force the parent to re-broadcast so the overlay's
            // parent subscription observes the new child phase. Capture every
            // parent emission and assert one of them reflects the child's new
            // phase.
            const observedChildPhases: unknown[] = []
            const subscription = actor.subscribe(snapshot => {
                observedChildPhases.push(
                    (
                        snapshot as unknown as WithHardwareChild
                    ).children?.hardwareChild?.getSnapshot?.()?.value,
                )
            })
            child.send({ type: 'AWAITING_APPROVAL' })
            subscription.unsubscribe()

            expect(observedChildPhases).toContainEqual({
                active: 'awaiting_approval',
            })
            // The re-emit surfaced the child change without altering the
            // parent's own state.
            expect(actor.getSnapshot().value).toEqual({ signing: 'hardware' })
        })

        it('hardware child success → results accumulated, machine completes', async () => {
            const machine = signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    hardwareSigningMachine: fromPromise(async () => ({
                        kind: 'success' as const,
                        results: [hwResult],
                    })) as never,
                    transportActor: fromPromise(
                        async (): Promise<TransportResult> =>
                            mockTransportResult,
                    ),
                },
            })

            const actor = createActor(machine, { input: inputForHardware() })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            const state = await waitFor(actor, s => s.matches('completed'))
            expect(state.context.signingResults).toEqual([hwResult])
            expect(state.context.completedCustodies).toContain('hardware')
        })

        it('hardware child rejected → machine reaches rejected state', async () => {
            const machine = signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    hardwareSigningMachine: fromPromise(async () => ({
                        kind: 'rejected' as const,
                    })) as never,
                    transportActor: fromPromise(
                        async (): Promise<TransportResult> =>
                            mockTransportResult,
                    ),
                },
            })

            const actor = createActor(machine, { input: inputForHardware() })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            const state = await waitFor(actor, s => s.matches('rejected'))
            expect(state.matches('rejected')).toBe(true)
        })

        it('hardware child error → machine reaches failed with the error cause', async () => {
            const cause = new Error('ledger bluetooth off')
            const machine = signingMachine.provide({
                actors: {
                    analyzerActor: fromPromise(
                        async (): Promise<SignableAnalysis[]> => [mockAnalysis],
                    ),
                    hardwareSigningMachine: fromPromise(async () => ({
                        kind: 'error' as const,
                        error: { kind: 'bluetooth_disabled', cause },
                    })) as never,
                    transportActor: fromPromise(
                        async (): Promise<TransportResult> =>
                            mockTransportResult,
                    ),
                },
            })

            const actor = createActor(machine, { input: inputForHardware() })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })

            const state = await waitFor(actor, s => s.matches('failed'))
            expect(state.context.error).toBe(cause)
            expect(state.context.failedDuringState).toBe('signing')
        })
    })

    describe('on a chain other than Algorand', () => {
        const SECOND_CHAIN_ID: ChainId = 'ethereum'
        const secondScope = { chainId: SECOND_CHAIN_ID, networkId: 'mainnet' }

        beforeAll(() => registerAlgorandRulesAs(SECOND_CHAIN_ID))

        const secondChainAccount = {
            ...mockAlgo25Account,
            chains: {
                [SECOND_CHAIN_ID]: {
                    address: MOCK_ADDRESS,
                    keyPairId: 'key-1',
                },
            },
        } as WalletAccount
        const secondChainRequest: TransactionSignRequest = {
            ...mockRequest,
            txs: [makeUnsignedTransaction(MOCK_ADDRESS, secondScope)],
        }
        const secondChainInput = (): SigningMachineInput =>
            makeInput({
                request: secondChainRequest,
                scope: secondScope,
                allAccounts: [secondChainAccount],
            })

        const secondDecode = vi.fn()
        const secondAutoApproveLocal = vi.fn()

        // The real analyzer, so the machine resolves the reviewer itself.
        const realAnalyzerMachine = mockedMachine.provide({
            actors: { analyzerActor },
        })

        beforeEach(() => {
            secondDecode.mockReset().mockResolvedValue({
                totalFees: 7n,
                signableAddresses: [MOCK_ADDRESS],
            })
            secondAutoApproveLocal.mockReset().mockReturnValue(true)
            // Algorand's reviewer refuses every request, so reaching it fails.
            registerFakeReviewerAdapter({
                decoder: {
                    decode: vi.fn(async () => {
                        throw new GenesisHashMismatchError(
                            'mainnet',
                            0,
                            'EXPECTED',
                            'ACTUAL',
                        )
                    }),
                },
            })
            reviewerChainAdapters.register(
                fakeReviewerAdapter({
                    chainId: SECOND_CHAIN_ID,
                    decoder: { decode: secondDecode },
                    policy: { autoApproveLocal: secondAutoApproveLocal },
                }),
            )
            registerFakeTransactionPlanner()
        })

        it("reviews the request with its own chain's reviewer", async () => {
            const actor = createActor(realAnalyzerMachine, {
                input: secondChainInput(),
            })
            actor.start()

            const state = await waitFor(actor, s => s.matches('awaiting_user'))

            expect(state.context.analyses?.map(a => a.totalFees)).toEqual([7n])
        })

        it("refuses a local request its chain's policy won't sign unreviewed", async () => {
            secondAutoApproveLocal.mockReturnValue(false)

            const actor = createActor(realAnalyzerMachine, {
                input: secondChainInput(),
            })
            actor.start()

            const state = await waitFor(actor, s => s.matches('failed'))

            expect(state.context.error).toBeInstanceOf(ReviewRequiredError)
            expect(state.can({ type: 'RETRY' })).toBe(false)
        })

        it("plans, signs and assembles a chain-neutral request through its chain's planner", async () => {
            const transaction = makeUnsignedTransaction(
                MOCK_ADDRESS,
                secondScope,
            )
            const keyStore = {
                sign: vi.fn(async (_keyPairId: string, payload: Uint8Array) =>
                    payload.map(byte => byte ^ 0xff),
                ),
            }
            // Only delivery is stubbed: review, signing and assembly are real.
            const machine = signingMachine.provide({
                actors: {
                    transportActor: fromPromise(
                        async (): Promise<TransportResult> =>
                            mockTransportResult,
                    ),
                },
            })
            const actor = createActor(machine, {
                input: {
                    ...secondChainInput(),
                    keyStore,
                    request: { ...mockRequest, txs: [transaction] },
                },
            })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            const state = await waitFor(actor, s => s.matches('completed'))

            expect(state.context.signableGroups).toEqual([
                expect.objectContaining({
                    data: {
                        type: 'transactions',
                        transactions: [transaction],
                    },
                    signerAddress: MOCK_ADDRESS,
                }),
            ])
            expect(secondDecode).toHaveBeenCalledWith(
                state.context.signableGroups?.[0],
                expect.anything(),
            )
            const planned = new Uint8Array(
                new TextEncoder().encode(MOCK_ADDRESS),
            )
            expect(keyStore.sign).toHaveBeenCalledExactlyOnceWith(
                'key-1',
                planned,
                SIGNING_KEY_DOMAIN,
            )
            expect(state.context.signingResults).toEqual([
                {
                    signedData: {
                        type: 'signed-transactions',
                        signed: [
                            {
                                scope: secondScope,
                                id: `signed-by-${MOCK_ADDRESS}`,
                                bytes: planned.map(byte => byte ^ 0xff),
                            },
                        ],
                        historyEntries: [
                            {
                                summary: expect.objectContaining({
                                    kind: 'transfer',
                                }),
                                chainData: { family: 'evm' },
                            },
                        ],
                    },
                    signers: [{ address: MOCK_ADDRESS }],
                    originalIndices: [0],
                },
            ])
            expect(state.context.transportResult).toEqual(mockTransportResult)
        })

        it('leaves a request a review screen shows to the user, whatever the policy', async () => {
            secondAutoApproveLocal.mockReturnValue(false)

            const actor = createActor(realAnalyzerMachine, {
                input: {
                    ...secondChainInput(),
                    request: {
                        ...secondChainRequest,
                        sourceType: 'walletconnect',
                    },
                },
            })
            actor.start()

            await waitFor(actor, s => s.matches('awaiting_user'))

            expect(secondAutoApproveLocal).not.toHaveBeenCalled()
        })
    })

    describe('on Algorand, a chain-neutral request', () => {
        const SENDER = makeTestAddress(1).toString()
        const strategyResult: SigningResult = {
            signedData: { type: 'transactions', signed: [] },
            signers: [{ address: SENDER }],
        }
        const signGroups = vi.fn(async () => [strategyResult])
        const keyStore = {
            sign: vi.fn(async (_keyPairId: string, payload: Uint8Array) =>
                payload.slice(0, 64),
            ),
        }
        let transportInput: { isKeyedByPlanner: boolean } | undefined

        const machine = signingMachine.provide({
            actors: {
                analyzerActor: fromPromise(
                    async (): Promise<SignableAnalysis[]> => [
                        { ...mockAnalysis, signableAddresses: [SENDER] },
                    ],
                ),
                transportActor: fromPromise(async ({ input }) => {
                    transportInput = input as { isKeyedByPlanner: boolean }
                    return mockTransportResult
                }),
            },
        })

        const neutralRequest = (
            overrides: Partial<TransactionSignRequest> = {},
        ): TransactionSignRequest =>
            ({
                ...mockRequest,
                txs: [
                    asUnsignedAlgorandTransaction(
                        makeTestPaymentTx(Address.fromString(SENDER), {
                            receiver: makeTestAddress(2),
                        }),
                    ),
                ],
                ...overrides,
            }) as TransactionSignRequest

        const sign = async (input: Partial<SigningMachineInput>) => {
            const actor = createActor(machine, {
                input: makeInput({
                    keyStore,
                    allAccounts: [
                        algo25Account(SENDER, { keyPairId: 'key-1' }),
                    ],
                    ...input,
                }),
            })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            return waitFor(actor, s => s.matches('completed'))
        }

        beforeEach(() => {
            registerFakeTransactionPlanner(fakeAlgorandTransactionPlanner())
            registerFakeLocalKeySignerAdapter({ signGroups })
            transportInput = undefined
        })

        it('signs an ed25519 key through the planner, never the Algorand strategy', async () => {
            const state = await sign({ request: neutralRequest() })

            expect(keyStore.sign).toHaveBeenCalledTimes(1)
            expect(signGroups).not.toHaveBeenCalled()
            expect(state.context.signingResults?.[0].signedData.type).toBe(
                'signed-transactions',
            )
            // Keyed by the account it signs for, so transport follows its rekey.
            expect(transportInput?.isKeyedBySigner).toBe(false)
        })

        it("signs a key in a scheme the planner doesn't plan through the Algorand strategy", async () => {
            const state = await sign({
                request: neutralRequest(),
                allAccounts: [quantumAccount(SENDER, { keyPairId: 'key-q' })],
            })

            expect(signGroups).toHaveBeenCalledWith(
                expect.objectContaining({
                    groups: [
                        expect.objectContaining({
                            signerAddress: SENDER,
                        }),
                    ],
                }),
            )
            expect(keyStore.sign).not.toHaveBeenCalled()
            expect(state.context.signingResults).toEqual([strategyResult])
        })

        it('refuses to sign a group that changed after the review', async () => {
            const request = neutralRequest()
            const actor = createActor(machine, {
                input: makeInput({
                    keyStore,
                    allAccounts: [
                        algo25Account(SENDER, { keyPairId: 'key-1' }),
                    ],
                    request,
                }),
            })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            // What a review-time step that mutates its input would leave:
            // a group id of a group that does not exist.
            ;(
                request.txs[0].payload as {
                    transaction: { group?: Uint8Array }
                }
            ).transaction.group = new Uint8Array(32).fill(1)
            actor.send({ type: 'USER_APPROVED' })

            const state = await waitFor(actor, s => s.matches('failed'))

            expect(state.context.error?.message).toContain(
                'group ID does not match',
            )
            expect(state.context.failedDuringState).toBe('signing')
            expect(keyStore.sign).not.toHaveBeenCalled()
        })

        it('re-checks the group when signing is retried', async () => {
            const request = neutralRequest()
            keyStore.sign.mockRejectedValueOnce(
                new SigningError('signer unavailable'),
            )
            const actor = createActor(machine, {
                input: makeInput({
                    keyStore,
                    allAccounts: [
                        algo25Account(SENDER, { keyPairId: 'key-1' }),
                    ],
                    request,
                }),
            })
            actor.start()
            await waitFor(actor, s => s.matches('awaiting_user'))
            actor.send({ type: 'USER_APPROVED' })
            await waitFor(actor, s => s.matches('failed'))
            ;(
                request.txs[0].payload as {
                    transaction: { group?: Uint8Array }
                }
            ).transaction.group = new Uint8Array(32).fill(1)

            actor.send({ type: 'RETRY' })

            // The re-check and the route back to `failed` are synchronous,
            // so a signer that ran would already be a second `sign` call.
            const state = actor.getSnapshot()
            expect(state.matches('failed')).toBe(true)
            expect(state.context.error?.message).toContain(
                'group ID does not match',
            )
            expect(keyStore.sign).toHaveBeenCalledTimes(1)
        })

        it('signs a multisig cosignature through the Algorand strategy, which the planner cannot assemble', async () => {
            const ensureKeyProven = vi.fn()
            await sign({
                request: neutralRequest({
                    sourceType: 'multisig-cosign',
                    signRequestId: 'sign-request-1',
                    transport: 'callback',
                }),
                ensureKeyProven,
            })

            expect(ensureKeyProven).not.toHaveBeenCalled()
            expect(signGroups).toHaveBeenCalledTimes(1)
            expect(keyStore.sign).not.toHaveBeenCalled()
        })
    })
})
