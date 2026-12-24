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
import { act, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createActor, fromPromise } from 'xstate'
import { config } from '@perawallet/wallet-core-config'
import { AppError } from '@perawallet/wallet-core-shared'
import type { SignableAnalysis, SigningResult } from '../../pipeline/types'

vi.mock('../useLocalKeyTransactionSigner', () => ({
    useLocalKeyTransactionSigner: () => ({ signTransactions: vi.fn() }),
}))
vi.mock('../useArbitraryDataSigner', () => ({
    useArbitraryDataSigner: () => ({ signArbitraryData: vi.fn() }),
}))
vi.mock('../useAuthDataSigner', () => ({
    useAuthDataSigner: () => ({ signAuthData: vi.fn() }),
}))
vi.mock('../useMultisigTransportAdapters', () => ({
    useMultisigTransportAdapters: () => ({ adaptersFor: () => ({}) }),
}))

const { accounts } = vi.hoisted(() => ({ accounts: [] as unknown[] }))
vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAllAccounts: () => accounts,
}))
vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    getSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))
vi.mock('../../machine/createSigningMachine')

import { algo25Account } from '../../__tests__/accounts'
import { registerFakeBroadcaster } from '../../__tests__/fakeBroadcaster'
import { registerFakePlannerAdapter } from '../../__tests__/fakePlannerAdapter'
import '../../__tests__/registerAlgorandAccounts'
import {
    asUnsignedAlgorandTransaction,
    fakeAlgorandTransactionPlanner,
    registerFakeTransactionPlanner,
} from '../../__tests__/transactions'
import { createSigningMachine } from '../../machine/createSigningMachine'
import { signingMachine } from '../../machine/signingMachine'
import { SigningError, SubmissionError } from '../../pipeline/errors'
import { useSigningStore } from '../../store'
import { useSignAndSubmitGroup } from '../useSignAndSubmitGroup'
import { __resetSigningActorRegistryForTests } from '../useSigningActorLifecycle'
import { useSigningRequest } from '../useSigningRequest'

const ADDRESS = 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'

const unansweredError = new SubmissionError(
    [],
    'unknown-outcome',
    Object.assign(new AppError('no answer', { retryable: true }), {
        code: 'network_unavailable',
    }),
    { isUnanswered: true },
)

const analysis: SignableAnalysis = {
    totalFees: 1000n,
    warnings: [],
    signableAddresses: [ADDRESS],
    riskLevel: 'low',
}
const signingResult: SigningResult = {
    signedData: { type: 'transactions', signed: [] },
    signers: [{ address: ADDRESS }],
}

const mockSignLocally = vi.hoisted(() => vi.fn())

// Signing is stubbed; the review gate, the ceiling and the callback transport are real.
const machine = signingMachine.provide({
    actors: {
        analyzerActor: fromPromise(async () => [analysis]),
        localKeySignerActor: fromPromise(() => mockSignLocally()),
    },
})

// Submits with a reviewed fee and approves the review.
const submitAndApprove = async () => {
    const { result } = renderHook(() => ({
        group: useSignAndSubmitGroup(),
        signing: useSigningRequest(),
    }))
    const onResolved = vi.fn()
    const onRejected = vi.fn()
    act(() => {
        result.current.group
            .submit({
                scope: { chainId: 'algorand', networkId: 'mainnet' },
                unsignedTxs: [
                    asUnsignedAlgorandTransaction({
                        sender: { toString: () => ADDRESS },
                        fee: 1000n,
                        type: 'pay',
                        bytesToSign: () => new Uint8Array(),
                    } as never),
                ],
                source: { name: 'send', description: 'test' },
                reviewFee: true,
            })
            .then(onResolved, onRejected)
    })
    await act(() => vi.advanceTimersByTimeAsync(0))
    const [request] = useSigningStore.getState().pendingSignRequests
    act(() => result.current.signing.signAndSendRequest(request))
    await act(() => vi.advanceTimersByTimeAsync(0))
    return { signing: result.current.signing, request, onResolved, onRejected }
}

describe('useSignAndSubmitGroup with a reviewed fee', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        mockSignLocally.mockReset().mockResolvedValue([signingResult])
        accounts.splice(
            0,
            accounts.length,
            algo25Account(ADDRESS, { keyPairId: 'key-1' }),
        )
        registerFakeTransactionPlanner(fakeAlgorandTransactionPlanner())
        registerFakePlannerAdapter({ signedTransactionsOf: () => [] })
        vi.mocked(createSigningMachine).mockImplementation(
            (request, allAccounts, deps) =>
                createActor(machine, {
                    id: request.id,
                    input: { request, allAccounts, ...deps },
                }) as never,
        )
        useSigningStore.getState().resetState()
        __resetSigningActorRegistryForTests()
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('reports an unanswered submit to the caller and closes the review, so a cancel cannot pass for a declined send', async () => {
        let failLateSubmit: (error: Error) => void = () => undefined
        registerFakeBroadcaster({
            submitAndAutoRefresh: () =>
                new Promise((_, reject) => {
                    failLateSubmit = reject
                }),
            submitTimeoutError: () => unansweredError,
        })
        const { signing, request, onRejected } = await submitAndApprove()

        await act(() =>
            vi.advanceTimersByTimeAsync(config.signingTransportTimeout - 1),
        )
        expect(onRejected).not.toHaveBeenCalled()
        await act(() => vi.advanceTimersByTimeAsync(1))
        act(() => signing.rejectRequest(request))
        await act(() => vi.advanceTimersByTimeAsync(0))

        expect(onRejected).toHaveBeenCalledExactlyOnceWith(unansweredError)
        expect(useSigningStore.getState().pendingSignRequests).toHaveLength(0)

        failLateSubmit(new Error('late answer'))
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(onRejected).toHaveBeenCalledTimes(1)
    })

    it('reports an answered failure to the caller once and leaves nothing that can resubmit', async () => {
        const answeredError = new SubmissionError(
            ['TXID'],
            'unknown-outcome',
            Object.assign(new Error('503'), { code: 'unknown_node_error' }),
        )
        const submitAndAutoRefresh = vi.fn().mockRejectedValue(answeredError)
        registerFakeBroadcaster({ submitAndAutoRefresh })

        const { signing, request, onRejected } = await submitAndApprove()

        expect(useSigningStore.getState().pendingSignRequests).toHaveLength(0)
        act(() => {
            signing.signAndSendRequest(request)
            signing.retryRequest(request)
        })
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(submitAndAutoRefresh).toHaveBeenCalledTimes(1)
        expect(onRejected).toHaveBeenCalledExactlyOnceWith(answeredError)
    })

    it('keeps the review open for a retry when signing fails before anything is submitted', async () => {
        mockSignLocally.mockRejectedValueOnce(new SigningError('refused'))
        const submitAndAutoRefresh = vi.fn().mockResolvedValue(['TXID'])
        registerFakeBroadcaster({ submitAndAutoRefresh })

        const { signing, request, onResolved, onRejected } =
            await submitAndApprove()

        expect(onRejected).not.toHaveBeenCalled()
        expect(useSigningStore.getState().pendingSignRequests).toHaveLength(1)
        act(() => signing.retryRequest(request))
        await act(() => vi.advanceTimersByTimeAsync(0))
        expect(onResolved).toHaveBeenCalledExactlyOnceWith({ txIds: ['TXID'] })
        expect(submitAndAutoRefresh).toHaveBeenCalledTimes(1)
    })
})
