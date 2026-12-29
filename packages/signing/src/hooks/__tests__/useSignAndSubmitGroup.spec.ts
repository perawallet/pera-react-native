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

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    SignRequestProposedError,
    useSignAndSubmitGroup,
    UserRejectedSigningError,
} from '../useSignAndSubmitGroup'
import { signingEventBus } from '../../pipeline/signingEventBus'
import type {
    ChainScope,
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import type { UnsignedTransactionSignRequest } from '../../models'
import { registerFakeBroadcaster } from '../../__tests__/fakeBroadcaster'

const mockAddSignRequest = vi.fn()
const mockSubmitAndAutoRefresh = vi.fn()

vi.mock('../useSigningRequest', () => ({
    useSigningRequest: () => ({
        addSignRequest: mockAddSignRequest,
    }),
}))

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'testnet' }

const fakeTxn: UnsignedTransaction = {
    scope: SCOPE,
    payload: {},
    summary: {
        kind: 'transfer',
        title: { key: 'send' },
        direction: 'out',
        icon: 'send',
    },
    chainData: { family: 'algorand' },
}

const signedTxn = (byte: number): SignedTransaction => ({
    scope: SCOPE,
    id: `tx${byte}`,
    bytes: new Uint8Array([byte]),
})

describe('useSignAndSubmitGroup', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerFakeBroadcaster({
            submitAndAutoRefresh: mockSubmitAndAutoRefresh,
        })
    })

    it('resolves with the algod txIds after the pipeline approves', async () => {
        mockSubmitAndAutoRefresh.mockResolvedValue(['tx1', 'tx2'])
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn, fakeTxn],
                source: { name: 'opt-in', description: 'test' },
                intentKey: { kind: 'card', action: 'deposit', baseUnits: '10' },
            }),
        )

        // Drive the request: pretend the pipeline signed both txns.
        const signed = [signedTxn(1), signedTxn(2)]
        await captured?.approve?.(signed)

        await expect(promise).resolves.toEqual({ txIds: ['tx1', 'tx2'] })
        // Internal flows must stamp `sourceType: 'local'` (or omit it) —
        // never one of `INTERACTIVE_SOURCES`. Asserting the field guards
        // against a regression where the swap flow accidentally pulls in
        // the standard review/completion sheets.
        expect(captured?.transport).toBe('callback')
        expect(captured?.sourceType).toBe('local')
        expect(captured?.txs).toEqual([fakeTxn, fakeTxn])
        expect(captured).not.toHaveProperty('chainId')
        expect(mockSubmitAndAutoRefresh).toHaveBeenCalledWith(SCOPE, signed, {
            flow: 'sign-and-submit',
            intentKey: { kind: 'card', action: 'deposit', baseUnits: '10' },
        })
    })

    it('requires interactive approval of the exact repriced group', async () => {
        mockSubmitAndAutoRefresh.mockResolvedValueOnce(['tx1'])
        const { result } = renderHook(() => useSignAndSubmitGroup())
        const pending = result.current.submit({
            scope: SCOPE,
            unsignedTxs: [fakeTxn],
            source: { name: 'opt-in', description: 'test' },
            reviewFee: true,
        })
        const [[request]] = mockAddSignRequest.mock.calls
        expect(request).toMatchObject({
            sourceType: 'local-fee-review',
            transport: 'callback',
            txs: [fakeTxn],
        })
        expect(mockSubmitAndAutoRefresh).not.toHaveBeenCalled()
        await request.approve([signedTxn(1)])
        await expect(pending).resolves.toEqual({ txIds: ['tx1'] })
    })

    it('submits only the signed slots when the pipeline pads with null', async () => {
        mockSubmitAndAutoRefresh.mockResolvedValue(['tx1'])
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn, fakeTxn],
                source: { name: 'opt-in', description: 'test' },
            }),
        )
        const signed = signedTxn(1)
        await captured?.approve?.([signed, null])

        await promise
        expect(mockSubmitAndAutoRefresh.mock.calls[0][1]).toEqual([signed])
    })

    it('rethrows a submit failure from approve so the transport fails the machine', async () => {
        // Without the rethrow, the callback transport resolves and the
        // machine reaches `completed` — publishing success events for a
        // failed submission.
        mockSubmitAndAutoRefresh.mockRejectedValueOnce(new Error('overspend'))
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn],
                source: { name: 'opt-in', description: 'test' },
            }),
        )
        // Consume the expected rejection so a failing first assertion can't
        // leave an unhandled rejection that poisons the rest of the file.
        // (act() returns a thenable without .catch.)
        void promise.then(undefined, () => {})

        const signed = [signedTxn(1)]

        await expect(captured?.approve?.(signed)).rejects.toThrow('overspend')
        await expect(promise).rejects.toThrow('overspend')
    })

    it('rejects with UserRejectedSigningError when reject() fires', async () => {
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn],
                source: { name: 'opt-out', description: 'test' },
            }),
        )

        await captured?.reject?.()

        await expect(promise).rejects.toBeInstanceOf(UserRejectedSigningError)
        expect(mockSubmitAndAutoRefresh).not.toHaveBeenCalled()
    })

    it.each([false, true])(
        'rejects with SignRequestProposedError when its own request goes to co-signers (reviewFee: %s)',
        async reviewFee => {
            const { result } = renderHook(() => useSignAndSubmitGroup())
            const onRejected = vi.fn()
            void result.current
                .submit({
                    scope: SCOPE,
                    unsignedTxs: [fakeTxn],
                    source: { name: 'claim', description: 'test' },
                    reviewFee,
                })
                .catch(onRejected)
            const [request] = mockAddSignRequest.mock.lastCall!
            const publishProposed = (id: string) =>
                signingEventBus.publish({
                    type: 'transport-result',
                    request: { ...request, id },
                    result: {
                        type: 'proposed',
                        signRequestId: 'sr-1',
                        status: 'pending',
                        sourceType: 'local',
                    },
                })

            await act(async () => publishProposed('another-request'))
            expect(onRejected).not.toHaveBeenCalled()

            await act(async () => publishProposed(request.id))
            expect(onRejected).toHaveBeenCalledExactlyOnceWith(
                expect.any(SignRequestProposedError),
            )
        },
    )

    it('rejects with the original error when error() fires', async () => {
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )
        const upstream = new Error('LedgerDisconnected')

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn],
                source: { name: 'send', description: 'test' },
            }),
        )

        await captured?.error?.(upstream)

        await expect(promise).rejects.toBe(upstream)
        expect(mockSubmitAndAutoRefresh).not.toHaveBeenCalled()
    })

    it('wraps a non-Error rejection from submitAndAutoRefresh into a real Error', async () => {
        // Covers the false branch of `err instanceof Error` in the approve
        // path — promises can reject with primitives, and the hook normalises
        // those into Error so downstream consumers can rely on Error.message.
        mockSubmitAndAutoRefresh.mockRejectedValue('plain-string-failure')
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [fakeTxn],
                source: { name: 'opt-in', description: 'test' },
            }),
        )

        await expect(
            captured?.approve?.([signedTxn(1)]),
        ).rejects.toBeInstanceOf(Error)

        await expect(promise).rejects.toBeInstanceOf(Error)
        await expect(promise).rejects.toMatchObject({
            message: 'plain-string-failure',
        })
    })

    it('returns immediately with no submission when given an empty group', async () => {
        const { result } = renderHook(() => useSignAndSubmitGroup())

        const res = await act(async () =>
            result.current.submit({
                scope: SCOPE,
                unsignedTxs: [],
                source: { name: 'no-op', description: 'test' },
            }),
        )

        expect(res).toEqual({ txIds: [] })
        expect(mockAddSignRequest).not.toHaveBeenCalled()
        expect(mockSubmitAndAutoRefresh).not.toHaveBeenCalled()
    })

    it("self-submits through the chain's transport on a chain without a signing planner", async () => {
        const ethereumScope: ChainScope = {
            chainId: 'ethereum',
            networkId: 'mainnet',
        }
        const SEND_INTENT = {
            kind: 'send',
            sender: '0xa',
            receiver: '0xb',
            assetId: 'native',
            baseUnits: '1',
        } as const
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: ethereumScope,
                unsignedTxs: [{ ...fakeTxn, scope: ethereumScope }],
                source: { name: 'send', description: 'test' },
                intentKey: SEND_INTENT,
            }),
        )
        await captured?.approve?.([], { txIds: ['0xhash'] })

        await expect(promise).resolves.toEqual({ txIds: ['0xhash'] })
        expect(captured?.transport).toBe('submit-and-answer')
        expect(captured?.intentKey).toBe(SEND_INTENT)
        expect(captured?.sourceType).toBe('local')
        expect(mockSubmitAndAutoRefresh).not.toHaveBeenCalled()
    })

    it('rejects a self-submitted send the user declines', async () => {
        let captured: Optional<UnsignedTransactionSignRequest>
        mockAddSignRequest.mockImplementation(
            (r: UnsignedTransactionSignRequest) => {
                captured = r
            },
        )

        const { result } = renderHook(() => useSignAndSubmitGroup())

        const promise = act(async () =>
            result.current.submit({
                scope: { chainId: 'ethereum', networkId: 'mainnet' },
                unsignedTxs: [fakeTxn],
                source: { name: 'send', description: 'test' },
            }),
        )
        await captured?.reject?.()

        await expect(promise).rejects.toBeInstanceOf(UserRejectedSigningError)
    })
})
