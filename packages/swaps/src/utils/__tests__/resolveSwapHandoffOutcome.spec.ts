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

import { describe, test, expect, vi, beforeEach } from 'vitest'

const mockFunnel = vi.hoisted(() => ({
    lateCompleted: vi.fn(),
    lateFailed: vi.fn(),
}))
vi.mock('../../analytics', () => ({ swapFunnel: mockFunnel }))

vi.mock('@perawallet/wallet-core-signing', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-signing')>()
    return {
        ...actual,
        completeMultisigHandoff: vi.fn(),
        deriveSubmissionAttemptFromBytes: vi.fn(),
    }
})

import {
    completeMultisigHandoff,
    deriveSubmissionAttemptFromBytes,
    SubmissionError,
    type MultisigHandoffCompletionDeps,
} from '@perawallet/wallet-core-signing'
import { useDeviceStore } from '@perawallet/wallet-core-device'
import { SwapPartlySentError } from '../../errors'
import type { SwapHandoffRecord } from '../../models'
import {
    resolveSwapHandoffOutcome,
    type SwapHandoffResolutionDeps,
} from '../resolveSwapHandoffOutcome'

const nodeError = (code: string) =>
    Object.assign(new Error(code), { code }) as ConstructorParameters<
        typeof SubmissionError
    >[2]

const PRESIGNED_BYTES = new Uint8Array([1, 1, 1])
const ASSEMBLED_BYTES = new Uint8Array([2, 2, 2])

const makeRecord = (
    overrides: Partial<SwapHandoffRecord> = {},
): SwapHandoffRecord => ({
    swapIdStr: '42',
    signRequestId: 'req-1',
    scope: { chainId: 'algorand', networkId: 'mainnet' },
    multisigAddress: 'JOINT_ADDR',
    deviceId: 'device-1',
    msigMetadata: { version: 1, threshold: 2, addresses: ['A', 'B'] },
    // One group: a pre-signed slot followed by a to-sign slot.
    plan: [
        {
            slots: [
                { kind: 'preSigned', signedTxnBase64: 'cHJlc2lnbmVk' },
                { kind: 'toSign', flatIndex: 0 },
            ],
            purpose: 'swap',
        },
    ],
    expectedRawTransactionsBase64: ['cmF3'],
    registeredAt: 1,
    ...overrides,
})

const makeDeps = (): {
    [K in keyof SwapHandoffResolutionDeps]: ReturnType<typeof vi.fn>
} => ({
    submitGroup: vi.fn().mockResolvedValue(['txid-1']),
    markSubmitted: vi.fn(),
    decodeBase64: vi.fn().mockReturnValue(PRESIGNED_BYTES),
    reportOrder: vi.fn().mockResolvedValue(undefined),
    markConfirmed: vi.fn().mockResolvedValue(undefined),
    removeHandoff: vi.fn(),
    reportError: vi.fn(),
    declineSignRequest: vi.fn().mockResolvedValue(undefined),
    recordSubmissionAttempt: vi.fn().mockResolvedValue('attempt-1'),
    markSubmissionUnknown: vi.fn().mockResolvedValue(undefined),
    markSubmissionFailed: vi.fn().mockResolvedValue(undefined),
})

// The completion orchestration (submit -> record -> mark-confirmed, decline on
// failure, cleanup) is chain-owned and covered where it lives; this suite drives
// the collaborators the swap hands it.
describe('resolveSwapHandoffOutcome', () => {
    let deps: ReturnType<typeof makeDeps>

    const resolve = async (
        record: SwapHandoffRecord = makeRecord(),
        outcome: Parameters<typeof resolveSwapHandoffOutcome>[0]['outcome'] = {
            kind: 'ready',
            assembledBytes: [ASSEMBLED_BYTES],
        },
    ): Promise<MultisigHandoffCompletionDeps> => {
        await resolveSwapHandoffOutcome({
            outcome,
            record,
            deps: deps as unknown as SwapHandoffResolutionDeps,
        })
        return vi.mocked(completeMultisigHandoff).mock.calls[0][1].deps
    }

    beforeEach(() => {
        deps = makeDeps()
        useDeviceStore.getState().resetState()
        vi.mocked(completeMultisigHandoff).mockReset().mockResolvedValue()
        vi.mocked(deriveSubmissionAttemptFromBytes)
            .mockReset()
            .mockReturnValue({
                txIds: ['derived-1'],
                chainData: { family: 'algorand', lastValid: 200 },
            })
    })

    test('hands the shared orchestrator the outcome and the txIds persisted by a previous session', async () => {
        const outcome = { kind: 'soft-reject', reason: 'expired' } as const
        const record = makeRecord({
            submission: { txIds: ['txid-persisted'], submittedAt: 2 },
        })

        await resolve(record, outcome)

        expect(completeMultisigHandoff).toHaveBeenCalledWith(
            record.scope.chainId,
            expect.objectContaining({
                outcome,
                alreadySubmittedTxIds: ['txid-persisted'],
            }),
        )
    })

    test('reports how the co-signed swap ended to the funnel', async () => {
        const completionDeps = await resolve()

        await completionDeps.onSubmitted(['txid-1'])
        expect(mockFunnel.lateCompleted).toHaveBeenLastCalledWith('42')

        await completionDeps.onSoftRejected('expired')
        expect(mockFunnel.lateFailed).toHaveBeenLastCalledWith(
            '42',
            'signing',
            'expired',
        )

        await completionDeps.onFailed()
        expect(mockFunnel.lateFailed).toHaveBeenLastCalledWith(
            '42',
            'submission',
            'submission_failed',
        )
    })

    test('does not report a replayed submission as complete', async () => {
        mockFunnel.lateCompleted.mockClear()
        const completionDeps = await resolve(
            makeRecord({ submission: { txIds: ['txid-1'], submittedAt: 2 } }),
        )

        await completionDeps.onSubmitted(['txid-1'])

        expect(mockFunnel.lateCompleted).not.toHaveBeenCalled()
    })

    test('does not claim a prior submission for a fresh record', async () => {
        await resolve()

        expect(
            vi.mocked(completeMultisigHandoff).mock.calls[0][1]
                .alreadySubmittedTxIds,
        ).toBeUndefined()
    })

    test('does not claim a submission whose outcome is unknown as landed', async () => {
        await resolve(
            makeRecord({
                submission: {
                    txIds: ['txid-1'],
                    submittedAt: 2,
                    isUnknown: true,
                },
            }),
        )

        expect(
            vi.mocked(completeMultisigHandoff).mock.calls[0][1]
                .alreadySubmittedTxIds,
        ).toBeUndefined()
    })

    test('submit: interleaves pre-signed + assembled bytes and submits the group', async () => {
        const completionDeps = await resolve()

        await expect(completionDeps.submit([ASSEMBLED_BYTES])).resolves.toEqual(
            ['txid-1'],
        )

        expect(deps.decodeBase64).toHaveBeenCalledWith('cHJlc2lnbmVk')
        expect(deps.submitGroup).toHaveBeenCalledWith([
            PRESIGNED_BYTES,
            ASSEMBLED_BYTES,
        ])
    })

    test('submit: submits each group separately for a multi-group swap', async () => {
        const record = makeRecord({
            plan: [
                { slots: [{ kind: 'toSign', flatIndex: 0 }] },
                { slots: [{ kind: 'toSign', flatIndex: 1 }] },
            ],
        })
        const a = new Uint8Array([10])
        const b = new Uint8Array([20])
        const completionDeps = await resolve(record)

        await completionDeps.submit([a, b])

        expect(deps.submitGroup).toHaveBeenCalledTimes(2)
        expect(deps.submitGroup).toHaveBeenNthCalledWith(1, [a])
        expect(deps.submitGroup).toHaveBeenNthCalledWith(2, [b])
    })

    test('submit: writes a ledger row per group before each submitGroup POST', async () => {
        const a = new Uint8Array([10])
        const b = new Uint8Array([20])
        const record = makeRecord({
            plan: [
                { slots: [{ kind: 'toSign', flatIndex: 0 }] },
                { slots: [{ kind: 'toSign', flatIndex: 1 }] },
            ],
        })
        vi.mocked(deriveSubmissionAttemptFromBytes)
            .mockReset()
            .mockImplementation((_chainId, bytes: readonly Uint8Array[]) =>
                bytes[0] === a
                    ? {
                          txIds: ['id-a'],
                          chainData: { family: 'algorand', lastValid: 20 },
                      }
                    : {
                          txIds: ['id-b'],
                          chainData: { family: 'algorand', lastValid: 40 },
                      },
            )
        const completionDeps = await resolve(record)

        await completionDeps.submit([a, b])

        expect(deps.recordSubmissionAttempt).toHaveBeenCalledTimes(2)
        expect(deps.recordSubmissionAttempt).toHaveBeenNthCalledWith(1, {
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            txIds: ['id-a'],
            flow: 'cosign',
            intentKey: { kind: 'cosign', signRequestId: 'req-1', swapId: '42' },
            // Without a sender no sender-scoped guard can match a cosign row,
            // which let a re-proposed shared-account swap past the guard.
            sender: 'JOINT_ADDR',
            chainData: { family: 'algorand', lastValid: 20 },
        })
        expect(deps.recordSubmissionAttempt).toHaveBeenNthCalledWith(2, {
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            txIds: ['id-b'],
            flow: 'cosign',
            intentKey: { kind: 'cosign', signRequestId: 'req-1', swapId: '42' },
            sender: 'JOINT_ADDR',
            chainData: { family: 'algorand', lastValid: 40 },
        })
        // The durable row must exist before the POST, not after.
        expect(
            deps.recordSubmissionAttempt.mock.invocationCallOrder[0],
        ).toBeLessThan(deps.submitGroup.mock.invocationCallOrder[0])
        expect(
            deps.recordSubmissionAttempt.mock.invocationCallOrder[1],
        ).toBeLessThan(deps.submitGroup.mock.invocationCallOrder[1])
    })

    test('submit: skips the ledger row when the group derives no tx ids', async () => {
        vi.mocked(deriveSubmissionAttemptFromBytes).mockReturnValueOnce({
            txIds: [],
        })
        const completionDeps = await resolve()

        await completionDeps.submit([ASSEMBLED_BYTES])

        expect(deps.recordSubmissionAttempt).not.toHaveBeenCalled()
        expect(deps.submitGroup).toHaveBeenCalledTimes(1)
    })

    test('submit: a missing assembled signature rejects without submitting a partial group', async () => {
        const completionDeps = await resolve()

        await expect(completionDeps.submit([])).rejects.toThrow()

        expect(deps.submitGroup).not.toHaveBeenCalled()
    })

    test.each([
        [
            'refused by the node',
            () =>
                deps.submitGroup
                    .mockResolvedValueOnce(['id-a'])
                    .mockRejectedValueOnce(
                        new SubmissionError(
                            ['id-b'],
                            'rejected-by-node',
                            nodeError('overspend'),
                        ),
                    ),
            [new Uint8Array([10]), new Uint8Array([20])],
        ],
        [
            'missing its signature',
            () => deps.submitGroup.mockResolvedValueOnce(['id-a']),
            [new Uint8Array([10])],
        ],
    ])(
        'submit: says the order was partly sent when a later group is %s',
        async (_, arrange, assembledBytes) => {
            arrange()
            const completionDeps = await resolve(
                makeRecord({
                    plan: [
                        { slots: [{ kind: 'toSign', flatIndex: 0 }] },
                        { slots: [{ kind: 'toSign', flatIndex: 1 }] },
                    ],
                }),
            )

            const error = await completionDeps
                .submit(assembledBytes)
                .catch((e: unknown) => e)

            expect(error).toBeInstanceOf(SwapPartlySentError)
            expect(error).toMatchObject({
                txIds: ['id-a'],
                metadata: { messageKey: 'swap.execution.partly_sent_body' },
            })
        },
    )

    describe('submit: a refused later group of a plan that says what each group moves', () => {
        const swap = { movesFunds: true, paysOnlyPeraFee: false }
        const fee = { movesFunds: true, paysOnlyPeraFee: true }
        const optIn = { movesFunds: false, paysOnlyPeraFee: false }
        const refused = new SubmissionError(
            ['id-b'],
            'rejected-by-node',
            nodeError('overspend'),
        )

        const submitWith = async (
            first: object,
            second: object,
            error = refused,
        ) => {
            deps.submitGroup
                .mockResolvedValueOnce(['id-a'])
                .mockRejectedValueOnce(error)
            const completionDeps = await resolve(
                makeRecord({
                    plan: [
                        {
                            slots: [{ kind: 'toSign', flatIndex: 0 }],
                            purpose: 'swap',
                            ...first,
                        },
                        {
                            slots: [{ kind: 'toSign', flatIndex: 1 }],
                            purpose: 'fee',
                            ...second,
                        },
                    ],
                }),
            )
            return {
                completionDeps,
                submitted: completionDeps.submit([
                    new Uint8Array([10]),
                    new Uint8Array([20]),
                ]),
            }
        }

        test('completes with what was sent when only the Pera fee is left', async () => {
            const { completionDeps, submitted } = await submitWith(swap, fee)

            const txIds = await submitted
            expect(txIds).toEqual(['id-a'])
            expect(deps.markSubmissionFailed).toHaveBeenCalledWith('attempt-1')

            await completionDeps.onSubmitted(txIds)
            expect(deps.reportOrder).toHaveBeenCalledWith({
                orderId: '42',
                report: {
                    status: 'sent',
                    transactions: [
                        {
                            scope: {
                                chainId: 'algorand',
                                networkId: 'mainnet',
                            },
                            txHash: 'id-a',
                            purpose: 'swap',
                        },
                    ],
                },
            })
        })

        test('is a plain failure when the sent group moved no funds', async () => {
            const { submitted } = await submitWith(optIn, swap)

            await expect(submitted).rejects.toBe(refused)
        })

        test.each([
            ['another part of the swap', swap, swap],
            ['the swap after its fee', fee, swap],
        ])('is partly sent when it was %s', async (_, first, second) => {
            const { submitted } = await submitWith(first, second)

            await expect(submitted).rejects.toBeInstanceOf(SwapPartlySentError)
        })

        test('keeps an unknown outcome on the fee unknown', async () => {
            const { submitted } = await submitWith(
                swap,
                fee,
                new SubmissionError(
                    ['id-b'],
                    'unknown-outcome',
                    nodeError('timeout'),
                ),
            )

            await expect(submitted).rejects.toMatchObject({
                classification: 'unknown-outcome',
                txIds: ['id-a', 'id-b'],
            })
        })
    })

    test('submit: an unknown outcome marks the attempt unknown and rethrows for the orchestrator to retain the handoff', async () => {
        deps.submitGroup.mockRejectedValueOnce(
            new SubmissionError(
                ['TXID'],
                'unknown-outcome',
                nodeError('network_unavailable'),
            ),
        )
        const completionDeps = await resolve()

        await expect(
            completionDeps.submit([ASSEMBLED_BYTES]),
        ).rejects.toMatchObject({
            classification: 'unknown-outcome',
            txIds: ['TXID'],
        })

        expect(deps.markSubmissionUnknown).toHaveBeenCalledWith('attempt-1')
        expect(deps.markSubmissionFailed).not.toHaveBeenCalled()
    })

    test('submit: an unknown outcome on a later group carries the earlier groups txIds too', async () => {
        const record = makeRecord({
            plan: [
                { slots: [{ kind: 'toSign', flatIndex: 0 }] },
                { slots: [{ kind: 'toSign', flatIndex: 1 }] },
            ],
        })
        deps.submitGroup
            .mockResolvedValueOnce(['first-group'])
            .mockRejectedValueOnce(
                new SubmissionError(
                    ['second-group'],
                    'unknown-outcome',
                    nodeError('network_unavailable'),
                ),
            )
        const completionDeps = await resolve(record)

        await expect(
            completionDeps.submit([new Uint8Array([1]), new Uint8Array([2])]),
        ).rejects.toMatchObject({
            classification: 'unknown-outcome',
            txIds: ['first-group', 'second-group'],
        })
    })

    test('submit: a rejection by the node marks the attempt failed and rethrows', async () => {
        const rejected = new SubmissionError(
            ['TXID'],
            'rejected-by-node',
            nodeError('overspend'),
        )
        deps.submitGroup.mockRejectedValueOnce(rejected)
        const completionDeps = await resolve()

        await expect(completionDeps.submit([ASSEMBLED_BYTES])).rejects.toBe(
            rejected,
        )

        expect(deps.markSubmissionFailed).toHaveBeenCalledWith('attempt-1')
        expect(deps.markSubmissionUnknown).not.toHaveBeenCalled()
    })

    test('forwards the durable marker, cleanup and error reporting to the swap collaborators', async () => {
        const completionDeps = await resolve()
        const error = new Error('boom')

        completionDeps.recordSubmitted?.(['txid-1'], { isUnknown: true })
        completionDeps.removeHandoff()
        completionDeps.reportError(error)
        await completionDeps.decline()
        await completionDeps.markConfirmed()

        expect(deps.markSubmitted).toHaveBeenCalledWith(['txid-1'], {
            isUnknown: true,
        })
        expect(deps.removeHandoff).toHaveBeenCalledWith('req-1')
        expect(deps.reportError).toHaveBeenCalledWith(error)
        expect(deps.declineSignRequest).toHaveBeenCalledWith('req-1')
        expect(deps.markConfirmed).toHaveBeenCalledWith({
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            deviceId: 'device-1',
            signRequestIds: ['req-1'],
        })
    })

    test('marks confirmed with the device id current at that moment', async () => {
        useDeviceStore.getState().setDeviceID('live', 'device-2')
        const completionDeps = await resolve()
        useDeviceStore.getState().setDeviceID('live', 'device-3')

        await completionDeps.markConfirmed()

        expect(deps.markConfirmed).toHaveBeenCalledWith(
            expect.objectContaining({ deviceId: 'device-3' }),
        )
    })

    test('onSubmitted reports every txid sent under its step label', async () => {
        const completionDeps = await resolve()

        await completionDeps.onSubmitted(['txid-1', 'txid-2'])

        expect(deps.reportOrder).toHaveBeenCalledWith({
            orderId: '42',
            report: {
                status: 'sent',
                transactions: [
                    {
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                        txHash: 'txid-1',
                        purpose: 'swap',
                    },
                    {
                        scope: { chainId: 'algorand', networkId: 'mainnet' },
                        txHash: 'txid-2',
                        purpose: 'swap',
                    },
                ],
            },
        })
    })

    test('onSubmitted reports nothing for a record from before the router', async () => {
        const record = makeRecord()
        delete record.plan[0].purpose
        const completionDeps = await resolve(record)

        await completionDeps.onSubmitted(['txid-1'])

        expect(deps.reportOrder).not.toHaveBeenCalled()
    })

    test('onSoftRejected cancels the order on a decline and an expiry', async () => {
        const completionDeps = await resolve()

        await completionDeps.onSoftRejected('declined')
        await completionDeps.onSoftRejected('expired')

        expect(deps.reportOrder).toHaveBeenCalledTimes(2)
        expect(deps.reportOrder).toHaveBeenNthCalledWith(2, {
            orderId: '42',
            report: { status: 'cancelled' },
        })
    })

    test('onFailed cancels the order: nothing reached the chain', async () => {
        const completionDeps = await resolve()

        await completionDeps.onFailed()

        expect(deps.reportOrder).toHaveBeenCalledWith({
            orderId: '42',
            report: { status: 'cancelled' },
        })
    })

    test('onFailed reports nothing once an earlier group reached the chain', async () => {
        const record = makeRecord({
            plan: [
                { slots: [{ kind: 'toSign', flatIndex: 0 }] },
                { slots: [{ kind: 'toSign', flatIndex: 1 }] },
            ],
        })
        deps.submitGroup
            .mockResolvedValueOnce(['first-group'])
            .mockRejectedValueOnce(
                new SubmissionError(
                    ['second-group'],
                    'rejected-by-node',
                    nodeError('overspend'),
                ),
            )
        const completionDeps = await resolve(record)
        await expect(
            completionDeps.submit([new Uint8Array([1]), new Uint8Array([2])]),
        ).rejects.toBeInstanceOf(SwapPartlySentError)

        await completionDeps.onFailed()

        expect(deps.reportOrder).not.toHaveBeenCalled()
    })
})
