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

import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    SubmissionError,
    TransportError,
    type BroadcasterChainAdapter,
    type DataTransport,
    type OnConfirmedHandler,
    type SubmissionFlow,
} from '@perawallet/wallet-core-signing'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { assertFixtureScope, FIXTURE_CHAIN_ID } from '../chain'
import type { Complete } from '../complete'
import {
    isFixtureNodeFailure,
    requestFixtureNode,
    type FixtureNodeStatus,
    type FixtureNodeSubmission,
} from '../node-client'
import { transactionIdOf } from './bytes'

type SettledHandler = Parameters<
    BroadcasterChainAdapter['setSubmissionSettledHandler']
>[1]

let onConfirmed: Nullable<OnConfirmedHandler> = null
const onSettled = new Map<SubmissionFlow, NonNullable<SettledHandler>>()

const nodeError = (code: string, cause: unknown) =>
    Object.assign(new Error(`fixturehex node: ${code}`, { cause }), { code })

const submit = async (
    scope: ChainScope,
    signedTransactions: readonly Uint8Array[],
): Promise<string[]> => {
    assertFixtureScope(scope)
    const ids = signedTransactions.map(transactionIdOf)
    try {
        await requestFixtureNode<FixtureNodeSubmission>('/transactions', {
            body: {
                transactions: signedTransactions.map(bytes =>
                    Array.from(bytes),
                ),
            },
        })
    } catch (error) {
        const status = isFixtureNodeFailure(error) ? error.status : undefined
        // The node already holds the group.
        if (status === 409) return ids
        throw new SubmissionError(
            ids,
            status === 400 ? 'rejected-by-node' : 'unknown-outcome',
            nodeError(
                isFixtureNodeFailure(error) ? error.code : 'no-answer',
                error,
            ),
        )
    }
    return ids
}

const waitForConfirmation = async (
    scope: ChainScope,
    txIds: readonly string[],
): Promise<void> => {
    assertFixtureScope(scope)
    for (const txId of txIds) {
        const { isConfirmed } = await requestFixtureNode<FixtureNodeStatus>(
            `/transactions/${txId}`,
        )
        if (!isConfirmed) throw new Error(`${txId} is not confirmed`)
    }
}

export const fixtureBroadcasterAdapter: Complete<BroadcasterChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    submit,
    waitForConfirmation,
    createSubmitTransport: capturedScope =>
        ({
            send: async ({ signedData }) => {
                if (signedData.type !== 'transactions') {
                    throw new TransportError(
                        'there are no transactions to send',
                    )
                }
                const txIds = await submit(
                    capturedScope,
                    signedData.signed.map(signed => signed.bytes),
                )
                return { type: 'submitted', txIds }
            },
        }) satisfies Complete<DataTransport>,
    submitAndAutoRefresh: async (scope, signedTransactions) => {
        const txIds = await submit(
            scope,
            signedTransactions.map(signed => signed.bytes),
        )
        // Confirmation is awaited behind the caller's back, and a wait that
        // fails settles nothing.
        void waitForConfirmation(scope, txIds)
            .then(() => onConfirmed?.([], scope))
            .catch(() => {})
        return txIds
    },
    findStaleGroupReason: async () => null,
    reconcileOpenSubmissions: async () => ({
        probed: 0,
        confirmed: 0,
        progressed: 0,
        failed: 0,
    }),
    // Nothing is recorded, so nothing is ever backing off.
    resetSubmissionBackoff: () => {},
    deriveSubmissionAttemptFromBytes: bytesList => ({
        txIds: bytesList.map(transactionIdOf),
    }),
    setOnConfirmedHandler: handler => {
        onConfirmed = handler
    },
    setSubmissionSettledHandler: (flow, handler) => {
        if (handler) onSettled.set(flow, handler)
        else onSettled.delete(flow)
    },
    submitTimeoutError: timeoutMs =>
        new TransportError(`no answer within ${timeoutMs}ms`),
}
