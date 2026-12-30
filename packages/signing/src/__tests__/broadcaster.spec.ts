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
    ChainAdapterNotRegisteredError,
    type SignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import * as signing from '../index'
import {
    broadcasterChainAdapters,
    createSubmitTransport,
    deriveSubmissionAttemptFromBytes,
    reconcileOpenSubmissions,
    setOnConfirmedHandler,
    setSubmissionSettledHandler,
    submitAndAutoRefresh,
    submitSignedGroup,
} from '../broadcaster'
import type { SigningResult, SourceMetadata } from '../pipeline/types'
import { TransportError } from '../pipeline/errors'
import { registerFakeBroadcaster } from './fakeBroadcaster'

const SCOPE = { chainId: 'algorand', networkId: 'testnet' } as const

describe('broadcaster wrappers', () => {
    it('forward their arguments to the adapter registered for the chain and return its result', async () => {
        const summary = { probed: 2, confirmed: 1, progressed: 0, failed: 1 }
        const derived = {
            txIds: ['TX1'],
            chainData: { family: 'algorand' as const, lastValid: 7 },
        }
        const handler = vi.fn()
        const adapter = registerFakeBroadcaster({
            submitAndAutoRefresh: vi.fn(async () => ['TX1']),
            submit: vi.fn(async () => ['TX2']),
            reconcileOpenSubmissions: vi.fn(async () => summary),
            deriveSubmissionAttemptFromBytes: vi.fn(() => derived),
        })
        const bytes = [new Uint8Array([1])]

        await expect(
            submitAndAutoRefresh(SCOPE, [], { flow: 'swap' }),
        ).resolves.toEqual(['TX1'])
        expect(adapter.submitAndAutoRefresh).toHaveBeenCalledWith(SCOPE, [], {
            flow: 'swap',
        })

        await expect(submitSignedGroup(SCOPE, bytes)).resolves.toEqual(['TX2'])
        expect(adapter.submit).toHaveBeenCalledWith(SCOPE, bytes)

        await expect(reconcileOpenSubmissions('algorand')).resolves.toBe(
            summary,
        )
        expect(deriveSubmissionAttemptFromBytes('algorand', bytes)).toBe(
            derived,
        )
        expect(adapter.deriveSubmissionAttemptFromBytes).toHaveBeenCalledWith(
            bytes,
        )

        setOnConfirmedHandler('algorand', handler)
        expect(adapter.setOnConfirmedHandler).toHaveBeenCalledWith(handler)
        setSubmissionSettledHandler('algorand', 'cosign', handler)
        expect(adapter.setSubmissionSettledHandler).toHaveBeenCalledWith(
            'cosign',
            handler,
        )
    })

    it('throw ChainAdapterNotRegisteredError when no adapter is registered', async () => {
        broadcasterChainAdapters.reset()

        await expect(
            Promise.resolve().then(() => submitAndAutoRefresh(SCOPE, [])),
        ).rejects.toBeInstanceOf(ChainAdapterNotRegisteredError)
        await expect(
            Promise.resolve().then(() => submitSignedGroup(SCOPE, [])),
        ).rejects.toBeInstanceOf(ChainAdapterNotRegisteredError)
        await expect(
            Promise.resolve().then(() => reconcileOpenSubmissions('algorand')),
        ).rejects.toBeInstanceOf(ChainAdapterNotRegisteredError)
        expect(() => deriveSubmissionAttemptFromBytes('algorand', [])).toThrow(
            ChainAdapterNotRegisteredError,
        )
        expect(() => setOnConfirmedHandler('algorand', null)).toThrow(
            ChainAdapterNotRegisteredError,
        )
        expect(() =>
            setSubmissionSettledHandler('algorand', 'swap', null),
        ).toThrow(ChainAdapterNotRegisteredError)
    })
})

describe('a partly signed transaction', () => {
    const complete: SignedTransaction = {
        scope: SCOPE,
        id: 'TX1',
        bytes: new Uint8Array([1]),
    }
    const partly: SignedTransaction = {
        ...complete,
        id: '',
        isPartiallySigned: true,
    }
    const source: SourceMetadata = { type: 'local' }

    const resultOf = (
        type: 'transactions' | 'signed-transactions',
        signed: SignedTransaction[],
    ): SigningResult => ({
        signedData:
            type === 'transactions'
                ? { type, signed }
                : { type, signed, historyEntries: [] },
        signers: [],
    })

    const registerWithSend = () => {
        const send = vi.fn(async () => ({
            type: 'submitted' as const,
            txIds: ['TX1'],
        }))
        const adapter = registerFakeBroadcaster({
            createSubmitTransport: vi.fn(() => ({ send })),
        })
        return { adapter, send }
    }

    it('is refused by submitAndAutoRefresh before the adapter sees it', async () => {
        const adapter = registerFakeBroadcaster()

        const failure = await submitAndAutoRefresh(SCOPE, [
            complete,
            partly,
        ]).catch((error: unknown) => error)

        expect(failure).toBeInstanceOf(TransportError)
        expect(failure).toMatchObject({ metadata: { retryable: false } })
        expect(adapter.submitAndAutoRefresh).not.toHaveBeenCalled()
    })

    it.each(['transactions', 'signed-transactions'] as const)(
        'is refused by the submit transport for %s before the adapter sees it',
        async type => {
            const { send } = registerWithSend()

            const failure = await createSubmitTransport(SCOPE)
                .send(resultOf(type, [complete, partly]), source)
                .catch((error: unknown) => error)

            expect(failure).toBeInstanceOf(TransportError)
            expect(failure).toMatchObject({ metadata: { retryable: false } })
            expect(send).not.toHaveBeenCalled()
        },
    )

    it('is found in a merged result that has holes', async () => {
        registerFakeBroadcaster()
        const merged: SignedTransaction[] = []
        merged[1] = partly

        await expect(
            submitAndAutoRefresh(SCOPE, merged),
        ).rejects.toBeInstanceOf(TransportError)
    })

    it('is told apart from a complete one, which goes through with its arguments unchanged', async () => {
        const { adapter, send } = registerWithSend()
        const result = resultOf('signed-transactions', [complete])

        await submitAndAutoRefresh(SCOPE, [complete], { flow: 'swap' })
        await createSubmitTransport(SCOPE).send(result, source, 'MSIG')

        expect(adapter.submitAndAutoRefresh).toHaveBeenCalledWith(
            SCOPE,
            [complete],
            { flow: 'swap' },
        )
        expect(adapter.createSubmitTransport).toHaveBeenCalledWith(SCOPE)
        expect(send).toHaveBeenCalledWith(result, source, 'MSIG')
    })
})

describe('signing root exports kept for other packages', () => {
    it.each([
        'submitAndAutoRefresh',
        'submitSignedGroup',
        'STALE_OPEN_ATTEMPT_MS',
        'deriveSubmissionAttemptFromBytes',
        'setSubmissionSettledHandler',
        'reconcileOpenSubmissions',
        'setOnConfirmedHandler',
        'broadcasterChainAdapters',
    ])('%s', name => {
        expect(signing).toHaveProperty(name)
        expect((signing as Record<string, unknown>)[name]).toBeDefined()
    })
})
