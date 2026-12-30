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
    createChainAdapterRegistry,
    type ChainId,
    type ChainScope,
    type ChainSubmissionData,
    type SignedTransaction,
} from '@perawallet/wallet-core-chain-contract'

import type { AppError, Nullable } from '@perawallet/wallet-core-shared'
import type { SignRequest } from './models'
import type { DataTransport } from './pipeline/types'
import type { IntentKey, SubmissionFlow } from './db/types'
import { TransportError } from './pipeline/errors'

export type OnConfirmedHandler = (
    affectedAddresses: string[],
    scope: ChainScope,
) => void | Promise<void>

/**
 * Invoked when the reconciler terminally settles an open attempt of a
 * registered flow, e.g. the cosign flow replays its post-submit tail on
 * confirmation, or fails + declines the retained handoff on a definitive
 * failure. Best-effort by contract: a throw is logged, never propagated.
 */
export type SubmissionSettledHandler = (
    txIds: string[],
    network: string,
    status: 'confirmed' | 'failed',
) => void | Promise<void>

export type ReconcileSummary = {
    /** Rows this pass examined, whether or not they settled. */
    probed: number
    confirmed: number
    /** Rows left open under a new status, such as one still short of its chain's finality. */
    progressed: number
    /** Rows settled as not on chain: failed, or replaced by another transaction. */
    failed: number
}

export type StaleGroupReason = 'already-on-chain' | 'expired'

export type DerivedSubmissionAttempt = {
    txIds: string[]
    chainData?: ChainSubmissionData
}

/**
 * The flow's identity, so a rebuild/retry can be matched against an earlier
 * unresolved attempt. Defaults to the generic flow.
 */
export type SubmitAndAutoRefreshOptions = {
    flow?: SubmissionFlow
    intentKey?: IntentKey
    sender?: string
}

/** The chain-specific leg of submitting signed transactions; registered by the chain package. */
export interface BroadcasterChainAdapter {
    chainId: ChainId
    /**
     * Sends one group's wire-encoded signed transactions to the scope's node,
     * in order and unchanged. Resolves with the submitted ids once the node
     * accepts them, including when it already holds them. Rejects with a
     * `SubmissionError`: `rejected-by-node`, not retryable, when the node refused them, or
     * `unknown-outcome` with the locally derived ids when no answer arrived,
     * since the group may still land. Records nothing and waits for nothing.
     */
    submit(
        scope: ChainScope,
        signedTransactions: readonly Uint8Array[],
    ): Promise<string[]>
    /**
     * Resolves once the chain confirms the submitted group, and at once for
     * no ids. Rejects when the chain refuses it, hasn't confirmed it within
     * the chain's own wait window, or can't be reached. Never settles a
     * submission attempt; the reconciler and `submitAndAutoRefresh` own that.
     */
    waitForConfirmation(
        scope: ChainScope,
        txIds: readonly string[],
    ): Promise<void>
    /** The transport re-checks `capturedScope` with `assertScopeUnchanged` at send time. */
    createSubmitTransport(capturedScope: ChainScope): DataTransport
    /**
     * Submits to `scope`'s node, not the selected network's, and resolves
     * with the tx ids once it accepts; confirmation is awaited in the background.
     */
    submitAndAutoRefresh(
        scope: ChainScope,
        signedTransactions: SignedTransaction[],
        options?: SubmitAndAutoRefreshOptions,
    ): Promise<string[]>
    /**
     * Why the chain says the request's group can never land, or `null`.
     * Resolves `null` on any doubt and never rejects: a false positive would
     * decline a live dApp request.
     */
    findStaleGroupReason(
        request: SignRequest,
    ): Promise<Nullable<StaleGroupReason>>
    reconcileOpenSubmissions(): Promise<ReconcileSummary>
    /** Makes every row waiting out a failed check due on the next reconcile, as on a reconnect. */
    resetSubmissionBackoff?(): void
    deriveSubmissionAttemptFromBytes(
        bytesList: readonly Uint8Array[],
    ): DerivedSubmissionAttempt
    setOnConfirmedHandler(handler: Nullable<OnConfirmedHandler>): void
    setSubmissionSettledHandler(
        flow: SubmissionFlow,
        handler: Nullable<SubmissionSettledHandler>,
    ): void
    /**
     * The error a submit fails with when there is no answer within
     * `timeoutMs`. Must be `metadata.retryable`, or RETRY can't re-enter
     * transporting.
     */
    submitTimeoutError(timeoutMs: number): AppError
}

export const broadcasterChainAdapters =
    createChainAdapterRegistry<BroadcasterChainAdapter>('broadcaster')

const refusePartiallySigned = (signed: readonly SignedTransaction[]): void => {
    // `some`, because a merged result can have holes.
    if (signed.some(transaction => transaction.isPartiallySigned)) {
        throw new TransportError(
            'the transaction is not fully signed',
            undefined,
            // Sending the same transaction again can't help.
            { retryable: false },
        )
    }
}

export const submitAndAutoRefresh = async (
    ...args: Parameters<BroadcasterChainAdapter['submitAndAutoRefresh']>
): Promise<string[]> => {
    refusePartiallySigned(args[1])
    return broadcasterChainAdapters
        .get(args[0].chainId)
        .submitAndAutoRefresh(...args)
}

/** The chain's submit transport, which never takes a partly signed transaction. */
export const createSubmitTransport = (scope: ChainScope): DataTransport => {
    const transport = broadcasterChainAdapters
        .get(scope.chainId)
        .createSubmitTransport(scope)
    return {
        send: async (result, source, multisigAddress) => {
            const { signedData } = result
            if (
                signedData.type === 'transactions' ||
                signedData.type === 'signed-transactions'
            ) {
                refusePartiallySigned(signedData.signed)
            }
            return transport.send(result, source, multisigAddress)
        },
    }
}

export const submitSignedGroup = (
    ...args: Parameters<BroadcasterChainAdapter['submit']>
) => broadcasterChainAdapters.get(args[0].chainId).submit(...args)

export const reconcileOpenSubmissions = (chainId: ChainId) =>
    broadcasterChainAdapters.get(chainId).reconcileOpenSubmissions()

export const resetSubmissionBackoff = (chainId: ChainId) =>
    broadcasterChainAdapters.get(chainId).resetSubmissionBackoff?.()

export const deriveSubmissionAttemptFromBytes = (
    chainId: ChainId,
    ...args: Parameters<
        BroadcasterChainAdapter['deriveSubmissionAttemptFromBytes']
    >
) =>
    broadcasterChainAdapters
        .get(chainId)
        .deriveSubmissionAttemptFromBytes(...args)

export const setOnConfirmedHandler = (
    chainId: ChainId,
    handler: Nullable<OnConfirmedHandler>,
) => broadcasterChainAdapters.get(chainId).setOnConfirmedHandler(handler)

export const setSubmissionSettledHandler = (
    chainId: ChainId,
    flow: SubmissionFlow,
    handler: Nullable<SubmissionSettledHandler>,
) =>
    broadcasterChainAdapters
        .get(chainId)
        .setSubmissionSettledHandler(flow, handler)
