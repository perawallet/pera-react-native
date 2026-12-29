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

import {
    bytesToHex,
    keccak256,
    type Hex,
    type TransactionSerialized,
} from 'viem'
import type {
    ChainContext,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { assertScopeUnchanged } from '@perawallet/wallet-core-chain-shared'
import { logger, toError } from '@perawallet/wallet-core-shared'
import {
    SubmissionError,
    TransportError,
    type BroadcasterChainAdapter,
    type DataTransport,
    type SubmissionFlow,
} from '@perawallet/wallet-core-signing'
import { EvmError, EvmErrorCode, toEvmError } from '../blockchain/errors'
import {
    createEvmClient,
    createEvmNodeClients,
} from '../blockchain/utils/createEvmClient'
import type { TokenSightings } from '../accounts/token-detection'
import type { EvmChain } from '../chains/types'
import {
    makeProbeFailuresDue,
    reconcileEthereumSubmissions,
    type ProbeFailureStreaks,
    type AbsenceSightings,
    type ProbeRotation,
    type SubmissionSettledHandlers,
} from './reconcile'
import { resumeEthereumCallBatches } from '../connect/callBatch/executor'
import {
    ETHEREUM_CONFIRMATION_TIMEOUT_MS,
    historyEntryOfSigned,
    submitAndRecordEthereumTransactions,
    submitEthereumTransactions,
    waitForEvmReceipt,
} from './submission'

export { ETHEREUM_CONFIRMATION_TIMEOUT_MS }

export type EthereumBroadcasterOptions = {
    confirmationTimeoutMs?: number
    tokenSightings?: TokenSightings
}

export const createEvmBroadcasterAdapter = (
    ctx: ChainContext,
    chain: EvmChain,
    options: EthereumBroadcasterOptions = {},
): BroadcasterChainAdapter => {
    const timeout =
        options.confirmationTimeoutMs ?? ETHEREUM_CONFIRMATION_TIMEOUT_MS
    const clientFor = (scope: ChainScope) => createEvmClient(scope, ctx, chain)
    const nodeClientsFor = (scope: ChainScope) =>
        createEvmNodeClients(scope, ctx, chain)
    const settleHandlers: SubmissionSettledHandlers = new Map()
    const probeFailures: ProbeFailureStreaks = new Map()
    const probeRotation: ProbeRotation = new Set()
    const absences: AbsenceSightings = new Map()
    const nativeSymbol = chain.row.nativeAsset.symbol

    // Logs the node's error rather than the SubmissionError wrapper:
    // `isExpectedError` reads the wrapper's own metadata and its status chain,
    // but only the node error knows whether the failure is the environment's.
    const reportSubmitFailure = (
        error: unknown,
        flow: SubmissionFlow,
    ): void => {
        // Refused before the node saw it for a wallet-side reason, so not an
        // EVM failure to group under evm.unknown.
        if (error instanceof TransportError) {
            logger.warn('Ethereum submission refused before broadcast', {
                error,
                chainId: chain.row.id,
                flow,
            })
            return
        }
        logger.error(
            toEvmError(
                error instanceof SubmissionError ? error.nodeError : error,
                nativeSymbol,
            ),
            {
                chainId: chain.row.id,
                flow,
                ...(error instanceof SubmissionError && {
                    classification: error.classification,
                }),
            },
        )
    }

    return {
        chainId: chain.row.id,
        submit: (scope, signedTransactions) =>
            submitEthereumTransactions(
                clientFor(scope),
                signedTransactions,
                chain,
            ),
        waitForConfirmation: async (scope, txIds) => {
            const client = clientFor(scope)
            await Promise.all(
                txIds.map(hash =>
                    waitForEvmReceipt(client, hash as Hex, timeout),
                ),
            )
        },
        createSubmitTransport: (capturedScope): DataTransport => ({
            send: async (result, source) => {
                const { signedData } = result
                if (signedData.type !== 'signed-transactions') {
                    throw new TransportError(
                        'Ethereum transport only supports signed transactions',
                    )
                }
                assertScopeUnchanged(capturedScope)
                let txIds: string[]
                try {
                    txIds = await submitAndRecordEthereumTransactions({
                        client: clientFor(capturedScope),
                        chain,
                        scope: capturedScope,
                        signedTransactions: signedData.signed.map(
                            signed => signed.bytes,
                        ),
                        historyEntries: signedData.historyEntries,
                        flow: 'pipeline',
                        intentKey: source.intentKey,
                        replacesTxId:
                            source.type === 'replacement'
                                ? source.replacesTxId
                                : undefined,
                    })
                } catch (error) {
                    reportSubmitFailure(error, 'pipeline')
                    // Keeps the classification: wrapping would make a node
                    // refusal look retryable.
                    if (
                        error instanceof SubmissionError ||
                        error instanceof TransportError
                    ) {
                        throw error
                    }
                    const cause = toError(error)
                    throw new TransportError(cause.message, cause)
                }
                // The transaction is in flight, so a failing callback must not
                // fail the pipeline; the dApp waits until its request expires.
                if (source.callbacks?.approve) {
                    try {
                        await source.callbacks.approve(result, { txIds })
                        return { type: 'submitted-and-answered', txIds }
                    } catch (error) {
                        logger.error(
                            'Ethereum transport: approve callback failed after submission',
                            { error },
                        )
                    }
                }
                return { type: 'submitted', txIds }
            },
        }),
        // Confirmation is the reconciler's, as for the pipeline's transport.
        submitAndAutoRefresh: async (scope, signedTransactions, options) => {
            const bytes = signedTransactions.map(signed => signed.bytes)
            const flow = options?.flow ?? 'pipeline'
            try {
                const historyEntries = await Promise.all(
                    bytes.map(serialized =>
                        historyEntryOfSigned(
                            bytesToHex(serialized) as TransactionSerialized,
                            chain,
                            scope,
                        ),
                    ),
                )
                return await submitAndRecordEthereumTransactions({
                    client: clientFor(scope),
                    chain,
                    scope,
                    signedTransactions: bytes,
                    historyEntries,
                    flow,
                    intentKey: options?.intentKey,
                })
            } catch (error) {
                reportSubmitFailure(error, flow)
                throw error
            }
        },
        // An unsigned request has no hash yet.
        findStaleGroupReason: async () => null,
        // Batches resume after the ledger is settled, since they read its
        // verdicts; not awaited, as a batch can wait minutes on a receipt.
        reconcileOpenSubmissions: async () => {
            const summary = await reconcileEthereumSubmissions({
                chain,
                settleHandlers,
                probeFailures,
                probeRotation,
                absences,
                getClient: clientFor,
                getNodeClients: nodeClientsFor,
                tokenSightings: options.tokenSightings,
            })
            void resumeEthereumCallBatches(ctx, chain, {
                confirmationTimeoutMs: timeout,
            })
            return summary
        },
        resetSubmissionBackoff: () => makeProbeFailuresDue(probeFailures),
        deriveSubmissionAttemptFromBytes: bytesList => ({
            txIds: bytesList.map(bytes => keccak256(bytes)),
            chainData: { family: 'evm' },
        }),
        // Ethereum confirms through the reconciler, not a completion handler.
        setOnConfirmedHandler: () => undefined,
        setSubmissionSettledHandler: (flow, handler) => {
            if (handler === null) {
                settleHandlers.delete(flow)
            } else {
                settleHandlers.set(flow, handler)
            }
        },
        submitTimeoutError: timeoutMs =>
            new SubmissionError(
                [],
                'unknown-outcome',
                new EvmError(
                    EvmErrorCode.TIMEOUT,
                    {},
                    new Error(
                        `Transaction submit timed out after ${timeoutMs}ms`,
                    ),
                ),
                { isUnanswered: true },
            ),
    }
}
