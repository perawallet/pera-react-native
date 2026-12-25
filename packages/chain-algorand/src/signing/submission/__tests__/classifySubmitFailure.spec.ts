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

import { describe, it, expect } from 'vitest'
import { AlgodError } from '../../../blockchain'
import { SubmissionError } from '@perawallet/wallet-core-signing'
import { classifySubmitFailure } from '../classifySubmitFailure'

const TX_IDS = ['TXID_A', 'TXID_B']

const algodHttpError = (status: number, message: string): Error =>
    Object.assign(
        new Error(
            `Network request error. Received status ${status} (): ${message}`,
        ),
        { status, response: { status, text: JSON.stringify({ message }) } },
    )

describe('classifySubmitFailure', () => {
    it('reports an already-in-ledger duplicate as success rather than a failure', () => {
        const outcome = classifySubmitFailure(
            new AlgodError('duplicate_txn', {}),
            TX_IDS,
            'test',
        )

        expect(outcome.kind).toBe('already-in-ledger')
    })

    it.each(['network_unavailable', 'unknown_node_error'] as const)(
        'classifies %s as unknown-outcome and keeps it retryable',
        code => {
            const outcome = classifySubmitFailure(
                new AlgodError(code, {}),
                TX_IDS,
                'test',
            )

            expect(outcome.kind).toBe('classified')
            if (outcome.kind !== 'classified') return
            expect(outcome.error.classification).toBe('unknown-outcome')
            expect(outcome.error.metadata.retryable).toBe(true)
            expect(outcome.error.txIds).toEqual(TX_IDS)
        },
    )

    it.each([
        ['network_unavailable', true],
        ['unknown_node_error', false],
        ['overspend', false],
    ] as const)('flags %s as unanswered: %s', (code, isUnanswered) => {
        const outcome = classifySubmitFailure(
            new AlgodError(code, {}),
            TX_IDS,
            'test',
        )

        expect(outcome.kind).toBe('classified')
        if (outcome.kind !== 'classified') return
        expect(outcome.error.isUnanswered).toBe(isUnanswered)
    })

    it.each([
        'TransactionPool.Remember: transaction TXID_A: asset 123 does not exist or has been deleted',
        'TransactionPool.Remember: transaction TXID_A: underflow on subtracting 50000000 from sender amount 30000000',
    ])('classifies a 400 as rejected-by-node: %s', message => {
        const outcome = classifySubmitFailure(
            algodHttpError(400, message),
            TX_IDS,
            'test',
        )

        expect(outcome).toMatchObject({
            kind: 'classified',
            error: { classification: 'rejected-by-node', isUnanswered: false },
        })
    })

    it.each([
        [401, 'Invalid API Token'],
        [403, 'Forbidden'],
        [404, 'Not Found'],
        [408, 'Request Timeout'],
        [429, 'Too Many Requests'],
        [500, 'internal error'],
        [400, 'transaction already in ledger'],
        [
            400,
            'failure broadcasting transaction to network: no peers - transaction group was []',
        ],
        [
            400,
            'TransactionPool.checkPendingQueueSize: transaction pool have reached capacity',
        ],
        [400, 'TransactionPool.ingest: no pending block evaluator'],
        [
            400,
            'TransactionPool.Remember: fee 1000 below threshold 2000 (8 per byte * 250 bytes)',
        ],
        [
            400,
            'TransactionPool.Remember: transaction TXID_A using an overlapping lease (sender, lease):(ADDR, 01)',
        ],
        [400, 'some wording the app has never seen'],
    ])(
        'keeps a %i as unknown-outcome when the transaction may be in the pool: %s',
        (status, message) => {
            const outcome = classifySubmitFailure(
                algodHttpError(status, message),
                TX_IDS,
                'test',
            )

            expect(outcome).toMatchObject({
                kind: 'classified',
                error: { classification: 'unknown-outcome' },
            })
        },
    )

    it.each([
        '',
        '<html><body>400 Bad Request</body></html>',
        '<html><body>TransactionPool.Remember: transaction TXID_A: asset 123 does not exist</body></html>',
    ])(
        'keeps a 400 as unknown-outcome when the body is not from algod: "%s"',
        text => {
            const outcome = classifySubmitFailure(
                Object.assign(
                    new Error(
                        `Network request error. Received status 400 (): ${text}`,
                    ),
                    { status: 400, response: { status: 400, text } },
                ),
                TX_IDS,
                'test',
            )

            expect(outcome).toMatchObject({
                kind: 'classified',
                error: { classification: 'unknown-outcome' },
            })
        },
    )

    it('flags a submit whose connection dropped as unanswered', () => {
        const outcome = classifySubmitFailure(
            new Error('fetch failed: The network connection was lost.'),
            TX_IDS,
            'test',
        )

        expect(outcome).toMatchObject({
            kind: 'classified',
            error: { classification: 'unknown-outcome', isUnanswered: true },
        })
    })

    it('classifies a node verdict as rejected-by-node and non-retryable', () => {
        const outcome = classifySubmitFailure(
            new AlgodError('overspend', {}),
            TX_IDS,
            'test',
        )

        expect(outcome.kind).toBe('classified')
        if (outcome.kind !== 'classified') return
        expect(outcome.error.classification).toBe('rejected-by-node')
        expect(outcome.error.metadata.retryable).toBe(false)
    })

    it('treats an aborted request as unknown-outcome, since the bytes may have reached the pool', () => {
        const timeout = new Error('aborted')
        timeout.name = 'TimeoutError'

        const outcome = classifySubmitFailure(timeout, TX_IDS, 'test')

        expect(outcome.kind).toBe('classified')
        if (outcome.kind !== 'classified') return
        expect(outcome.error.classification).toBe('unknown-outcome')
    })

    it('returns an empty-txId error rather than throwing when ids could not be derived', () => {
        const outcome = classifySubmitFailure(
            new AlgodError('overspend', {}),
            [],
            'test',
        )

        expect(outcome.kind).toBe('classified')
        if (outcome.kind !== 'classified') return
        expect(outcome.error.txIds).toEqual([])
    })
})
