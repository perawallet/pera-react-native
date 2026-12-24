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

import { useCallback } from 'react'
import type {
    ChainScope,
    SignedTransaction,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'

import {
    AppError,
    ErrorCategory,
    ErrorSeverity,
    generateOrderedUniqueId,
    type Nullable,
    type Optional,
    toError,
} from '@perawallet/wallet-core-shared'
import { submitAndAutoRefresh } from '../broadcaster'
import { plannerChainAdapters } from '../chain-adapter'
import type { IntentKey } from '../db/types'
import type { UnsignedTransactionSignRequest } from '../models'
import { signingEventBus } from '../pipeline/signingEventBus'
import { useSigningRequest } from './useSigningRequest'

/**
 * Thrown when the user dismisses the LedgerSigningContent sheet or the in-app
 * signing sheet for a headless request. Callers should treat this
 * as a non-fatal cancellation rather than a backend failure.
 */
export class UserRejectedSigningError extends AppError {
    constructor() {
        super('User rejected signing', {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.TRANSACTIONS,
        })
        this.name = 'UserRejectedSigningError'
    }
}

/**
 * Thrown when a shared account's request was handed to its co-signers, so there
 * is no transaction yet. Neither a failure nor a completed submit: callers leave
 * their flow, and the app shows the pending signatures.
 */
export class SignRequestProposedError extends AppError {
    constructor() {
        super('Sign request proposed to co-signers', {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.TRANSACTIONS,
        })
        this.name = 'SignRequestProposedError'
    }
}

export type SignAndSubmitGroupSource = {
    /** Short name shown in any sheet that renders pre-completion UI. */
    name: string
    /** Human-readable description for the same UI surfaces. */
    description: string
}

export type SignAndSubmitGroupParams = {
    scope: ChainScope
    /** Unsigned transactions, already grouped by the caller. */
    unsignedTxs: UnsignedTransaction[]
    /** Display metadata threaded through the pipeline. */
    source: SignAndSubmitGroupSource
    /** Ask for approval of the assembled group before signing. */
    reviewFee?: boolean
    /** Lets the caller find this attempt on the submission ledger; chains that submit for themselves don't record it. */
    intentKey?: IntentKey
}

export type SignAndSubmitGroupResult = {
    submit: (params: SignAndSubmitGroupParams) => Promise<{ txIds: string[] }>
}

/**
 * Submits a pre-built group through the signing pipeline. The originating
 * flow owns initial confirmation. Set `reviewFee` to show the assembled
 * transactions and wait for a new approval. Hardware wallet requests still
 * surface their device prompt. Algorand returns the signed bytes for this
 * hook to submit, and other chains submit through their own broadcaster.
 * Rejects with `SignRequestProposedError` when co-signers have to sign first.
 */
export const useSignAndSubmitGroup = (): SignAndSubmitGroupResult => {
    const { addSignRequest } = useSigningRequest()

    const submit = useCallback(
        ({
            scope,
            unsignedTxs,
            source,
            reviewFee = false,
            intentKey,
        }: SignAndSubmitGroupParams): Promise<{ txIds: string[] }> => {
            if (unsignedTxs.length === 0) {
                return Promise.resolve({ txIds: [] })
            }
            const sourceType = reviewFee ? 'local-fee-review' : 'local'
            const id = generateOrderedUniqueId()
            let unsubscribe: Optional<() => void>
            return new Promise<{ txIds: string[] }>((resolve, reject) => {
                // A proposal answers through no request callback. `onProposed`
                // isn't enough: a hardware-only proposer's draft never calls it.
                unsubscribe = signingEventBus.subscribe(event => {
                    if (
                        event.request.id === id &&
                        event.type === 'transport-result' &&
                        event.result.type === 'proposed'
                    ) {
                        reject(new SignRequestProposedError())
                    }
                })
                const callbacks = {
                    reject: async () => {
                        reject(new UserRejectedSigningError())
                    },
                    error: async (err: Error) => {
                        reject(err)
                    },
                }

                // A chain without Algorand's signing planner submits through
                // its own broadcaster's transport, which records the send on
                // the submission ledger with its history entry.
                if (!plannerChainAdapters.has(scope.chainId)) {
                    const selfSubmitted: UnsignedTransactionSignRequest = {
                        id,
                        type: 'transactions',
                        transport: 'submit-and-answer',
                        sourceType,
                        txs: unsignedTxs,
                        sourceMetadata: source,
                        approve: async (_signed, submission) => {
                            resolve({ txIds: submission?.txIds ?? [] })
                        },
                        ...callbacks,
                    }
                    addSignRequest(selfSubmitted)
                    return
                }

                const request: UnsignedTransactionSignRequest = {
                    id,
                    type: 'transactions',
                    transport: 'callback',
                    sourceType,
                    txs: unsignedTxs,
                    sourceMetadata: source,
                    approve: async (signed: Nullable<SignedTransaction>[]) => {
                        try {
                            // This local-submit request never filters slots (unlike the dApp enqueue
                            // path), so every entry is expected to be
                            // present — the null guard is defensive only.
                            const signedTxns = signed.filter(
                                (tx): tx is SignedTransaction => tx !== null,
                            )
                            const txIds = await submitAndAutoRefresh(
                                scope,
                                signedTxns,
                                { flow: 'sign-and-submit', intentKey },
                            )
                            resolve({ txIds })
                        } catch (err) {
                            const error = toError(err)
                            reject(error)
                            // Rethrow so the callback transport rejects too —
                            // otherwise the machine reaches `completed` and
                            // publishes success events for a failed
                            // submission. (The transport's error callback
                            // re-rejects the already-settled promise, which
                            // is a no-op.)
                            throw error
                        }
                    },
                    ...callbacks,
                }
                addSignRequest(request)
            }).finally(() => unsubscribe?.())
        },
        [addSignRequest],
    )

    return { submit }
}
