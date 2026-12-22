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
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
    SubmissionError,
    type IntentKey,
} from '@perawallet/wallet-core-signing'

type LedgerRow = {
    id: string
    txIds: string[]
    status: string
    intentKey: IntentKey
    sender: string
}

const mocks = vi.hoisted(() => ({
    submit: vi.fn(),
    awaitConfirmation: vi.fn(),
    reconcile: vi.fn(),
    ledger: [] as LedgerRow[],
    readLedger: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-signing', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-signing')
    >()),
    useSignAndSubmitGroup: () => ({ submit: mocks.submit }),
    reconcileOpenSubmissions: mocks.reconcile,
    getOpenSubmissionAttempts: async ({ sender }: { sender?: string }) => {
        mocks.readLedger()
        return mocks.ledger.filter(
            row =>
                ['submitted', 'unknown'].includes(row.status) &&
                (sender === undefined || row.sender === sender),
        )
    },
    getSubmissionAttemptsByTxIds: async ({
        txIds,
        statuses = ['submitted', 'unknown'],
    }: {
        txIds: string[]
        statuses?: string[]
    }) => {
        mocks.readLedger()
        return mocks.ledger.filter(
            row =>
                statuses.includes(row.status) &&
                row.txIds.some(id => txIds.includes(id)),
        )
    },
    resolveSubmissionAttempt: async ({
        id,
        status,
    }: {
        id: string
        status: string
    }) => {
        mocks.ledger.find(row => row.id === id)!.status = status
    },
}))

import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    CardEarlierTransactionPendingError,
    isCardConfirmationPending,
    isCardOutcomeUnknown,
    useSubmitAndConfirmMutation,
    type SubmitAndConfirmParams,
} from '../useSubmitAndConfirmMutation'
import { registerFakeCardAdapter } from '../../__tests__/fakeCardAdapter'

const SCOPES: ChainScope[] = [
    { chainId: 'algorand', networkId: 'testnet' } as const,
    { chainId: 'ethereum', networkId: 'sepolia' },
]

const buildTransactions = vi.fn()
const SOURCE = { name: 'test', description: 'test' }
const paramsFor = (
    action: SubmitAndConfirmParams['action'],
    amount: bigint = 10n,
    sender: string = 'SENDER',
): SubmitAndConfirmParams => ({
    sender,
    action,
    amount,
    buildTransactions,
    source: SOURCE,
})
const DEPOSIT = paramsFor('deposit')

const nodeError = (code: string) => Object.assign(new Error(code), { code })

const unansweredWithoutIds = () =>
    new SubmissionError(
        [],
        'unknown-outcome',
        nodeError('network_unavailable'),
        { isUnanswered: true },
    )

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>
        {children}
    </QueryClientProvider>
)

describe.each(SCOPES)('useSubmitAndConfirmMutation ($chainId)', SCOPE => {
    const mount = () => {
        const { result } = renderHook(
            () => useSubmitAndConfirmMutation(SCOPE),
            { wrapper },
        )
        return async (params: SubmitAndConfirmParams): Promise<unknown> => {
            let outcome: unknown
            await act(async () => {
                outcome = await result.current
                    .mutateAsync(params)
                    .catch((error: unknown) => error)
            })
            return outcome
        }
    }

    beforeEach(() => {
        vi.clearAllMocks()
        mocks.ledger = []
        mocks.readLedger.mockReset()
        buildTransactions.mockResolvedValue(['TXN'])
        mocks.reconcile.mockResolvedValue(undefined)
        mocks.awaitConfirmation.mockReset().mockResolvedValue(undefined)
        mocks.submit.mockReset().mockImplementation(async ({ intentKey }) => {
            const id = `TX${mocks.ledger.length + 1}`
            mocks.ledger.push({
                id,
                txIds: [id],
                status: 'submitted',
                intentKey,
                sender: 'SENDER',
            })
            return { txIds: [id] }
        })
        registerFakeCardAdapter({
            chainId: SCOPE.chainId,
            awaitConfirmation: mocks.awaitConfirmation,
        })
    })

    it("submits on the scope's chain and resolves once the transaction lands", async () => {
        const run = mount()

        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX1'] })

        expect(mocks.submit).toHaveBeenCalledExactlyOnceWith({
            scope: SCOPE,
            unsignedTxs: ['TXN'],
            source: SOURCE,
            intentKey: { kind: 'card', action: 'deposit', baseUnits: '10' },
        })
        expect(mocks.awaitConfirmation).toHaveBeenCalledWith(SCOPE, 'TX1')
    })

    it('skips the wait when nothing was submitted', async () => {
        mocks.submit.mockResolvedValue({ txIds: [] })

        await mount()(DEPOSIT)

        expect(mocks.awaitConfirmation).not.toHaveBeenCalled()
    })

    it('sends an identical transfer again once the first one is confirmed', async () => {
        const run = mount()

        await run(DEPOSIT)

        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX2'] })
    })

    it('propagates a submit failure that left nothing in flight', async () => {
        const rejected = new Error('rejected')
        mocks.submit.mockRejectedValue(rejected)

        expect(await mount()(DEPOSIT)).toBe(rejected)
        expect(mocks.awaitConfirmation).not.toHaveBeenCalled()
    })

    describe.each([
        'deposit',
        'withdraw-request',
        'withdraw-complete',
        'withdraw-cancel',
    ] as const)('%s whose confirmation is unknown', action => {
        const params = paramsFor(action)

        beforeEach(() => {
            mocks.awaitConfirmation.mockRejectedValue(new Error('node down'))
        })

        it('reports an unknown outcome with the transaction ids', async () => {
            const error = await mount()(params)

            expect(isCardOutcomeUnknown(error)).toBe(true)
            expect(error).toMatchObject({ txIds: ['TX1'] })
        })

        it('does not build or send again while still unknown', async () => {
            const run = mount()
            await run(params)

            expect(isCardOutcomeUnknown(await run(params))).toBe(true)
            expect(buildTransactions).toHaveBeenCalledTimes(1)
            expect(mocks.submit).toHaveBeenCalledTimes(1)
        })

        it('succeeds without sending when the first one landed', async () => {
            const run = mount()
            await run(params)
            mocks.reconcile.mockImplementation(async () => {
                mocks.ledger[0].status = 'confirmed'
            })

            expect(await run(params)).toEqual({ txIds: ['TX1'] })
            expect(mocks.submit).toHaveBeenCalledTimes(1)
        })

        it('sends a new one when the first provably failed', async () => {
            const run = mount()
            await run(params)
            mocks.ledger[0].status = 'failed'
            mocks.awaitConfirmation.mockResolvedValue(undefined)

            expect(await run(params)).toEqual({ txIds: ['TX2'] })
        })
    })

    it('still refuses to send after the screen was left and reopened', async () => {
        mocks.awaitConfirmation.mockRejectedValue(new Error('node down'))
        await mount()(DEPOSIT)

        const reopened = mount()

        expect(isCardOutcomeUnknown(await reopened(DEPOSIT))).toBe(true)
        const other = await reopened(paramsFor('deposit', 25n))
        expect(other).toBeInstanceOf(CardEarlierTransactionPendingError)
        expect(isCardOutcomeUnknown(other)).toBe(false)
        expect(mocks.submit).toHaveBeenCalledTimes(1)
    })

    it('sends a different amount once the unconfirmed one has landed', async () => {
        const run = mount()
        mocks.awaitConfirmation.mockRejectedValueOnce(new Error('node down'))
        await run(DEPOSIT)

        expect(await run(paramsFor('deposit', 25n))).toEqual({ txIds: ['TX2'] })
    })

    it('waits on the first transaction again when the ledger has no row for it', async () => {
        const run = mount()
        mocks.awaitConfirmation.mockRejectedValueOnce(new Error('node down'))
        await run(DEPOSIT)
        mocks.ledger = []

        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX1'] })
        expect(mocks.submit).toHaveBeenCalledTimes(1)
    })

    it('keeps a node rejection a failure that can be sent again', async () => {
        const run = mount()
        const rejection = new SubmissionError(
            ['TX1'],
            'rejected-by-node',
            nodeError('overspend'),
        )
        mocks.awaitConfirmation.mockRejectedValueOnce(rejection)

        expect(await run(DEPOSIT)).toBe(rejection)
        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX2'] })
    })

    it('treats a submit with no node answer as unknown and does not send again', async () => {
        const run = mount()
        const unanswered = new SubmissionError(
            ['TX1'],
            'unknown-outcome',
            nodeError('network_unavailable'),
        )
        mocks.submit.mockRejectedValueOnce(unanswered)
        mocks.awaitConfirmation.mockRejectedValue(new Error('node down'))

        expect(await run(DEPOSIT)).toBe(unanswered)
        const rechecked = await run(DEPOSIT)
        expect(isCardOutcomeUnknown(rechecked)).toBe(true)
        expect(isCardConfirmationPending(rechecked)).toBe(false)
        expect(mocks.submit).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['a plain timeout', () => new Error('timed out')],
        ['an unanswered error without ids', unansweredWithoutIds],
    ])('finds the ids of %s on the ledger', async (_, timeout) => {
        const run = mount()
        mocks.submit.mockImplementationOnce(async ({ intentKey }) => {
            mocks.ledger.push({
                id: 'TX1',
                txIds: ['TX1'],
                status: 'submitted',
                intentKey,
                sender: 'SENDER',
            })
            throw timeout()
        })

        const error = await run(DEPOSIT)

        expect(isCardOutcomeUnknown(error)).toBe(true)
        expect(isCardConfirmationPending(error)).toBe(false)
        expect(error).toMatchObject({ txIds: ['TX1'] })
        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX1'] })
        expect(mocks.submit).toHaveBeenCalledTimes(1)
    })

    it('does not remember an unanswered submit that nothing can identify', async () => {
        const run = mount()
        const unanswered = unansweredWithoutIds()
        mocks.submit.mockRejectedValueOnce(unanswered)

        expect(await run(DEPOSIT)).toBe(unanswered)
        expect(isCardConfirmationPending(unanswered)).toBe(false)
        expect(await run(DEPOSIT)).toEqual({ txIds: ['TX1'] })
    })

    it('stays unconfirmed when the recheck cannot read the ledger', async () => {
        const run = mount()
        mocks.awaitConfirmation.mockRejectedValue(new Error('node down'))
        await run(DEPOSIT)
        mocks.readLedger.mockImplementation(() => {
            throw new Error('database closed')
        })

        expect(isCardConfirmationPending(await run(DEPOSIT))).toBe(true)
        expect(mocks.submit).toHaveBeenCalledTimes(1)
    })

    it('ignores an open attempt from another sender', async () => {
        mocks.awaitConfirmation.mockRejectedValueOnce(new Error('node down'))
        const run = mount()
        await run(DEPOSIT)

        expect(await run(paramsFor('deposit', 10n, 'OTHER'))).toEqual({
            txIds: ['TX2'],
        })
    })

    it('says after reopening that the earlier submit may not have been sent', async () => {
        mocks.awaitConfirmation.mockRejectedValue(new Error('node down'))
        await mount()(DEPOSIT)

        const error = await mount()(DEPOSIT)

        expect(isCardOutcomeUnknown(error)).toBe(true)
        expect(isCardConfirmationPending(error)).toBe(false)
    })
})
