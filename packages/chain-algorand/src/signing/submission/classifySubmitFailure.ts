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

import { isAlgodError, toAlgodError, type AlgodError } from '../../blockchain'
import { logger } from '@perawallet/wallet-core-shared'
import { SubmissionError } from '@perawallet/wallet-core-signing'

// Set by the pool when it turns a transaction down; anchored, so a proxy's
// page or a wording we don't know never counts as a refusal.
const POOL_REFUSAL_RE = /^TransactionPool\.Remember: /

// Pool replies that don't prove these bytes stayed out. Algod checks leases
// before ids, so a resend of a landed transaction can clash with its own lease.
const NO_VERDICT_RE =
    /already in ledger|overlapping lease|reached capacity|no pending block evaluator|below threshold/

/**
 * Whether the node answered and refused. Anything not recognisable as algod's
 * own refusal leaves the transaction's fate unknown until verified on-chain.
 */
const isNodeVerdict = (error: AlgodError): boolean => {
    if (isAlgodError(error, 'network_unavailable')) return false
    if (isAlgodError(error, 'unknown_node_error')) {
        const { raw, status } = error.params
        return (
            status === 400 &&
            POOL_REFUSAL_RE.test(raw) &&
            !NO_VERDICT_RE.test(raw)
        )
    }
    return true
}

export type SubmitFailureOutcome =
    | { kind: 'already-in-ledger' }
    | { kind: 'classified'; error: SubmissionError }

/**
 * Turns a raw submit throw into either proof of success or a classified
 * failure. `source` only labels the log context, so each submit path stays
 * distinguishable in the field.
 */
export const classifySubmitFailure = (
    error: unknown,
    txIds: string[],
    source: string,
): SubmitFailureOutcome => {
    const algodError = toAlgodError(error)
    // The SubmissionError surfaces only the classification; log the node's
    // actual response so no-verdict failures stay diagnosable in the field.
    logger.warn('Submit failed', {
        source,
        code: algodError.code,
        message: algodError.message,
    })
    // "Already in ledger" is proof of success — the bytes are committed
    // (typically a retry after a lost response).
    if (algodError.code === 'duplicate_txn') {
        return { kind: 'already-in-ledger' }
    }
    return {
        kind: 'classified',
        error: new SubmissionError(
            txIds,
            isNodeVerdict(algodError) ? 'rejected-by-node' : 'unknown-outcome',
            algodError,
            // `unknown_node_error` is a reply the parser couldn't read, so only a transport failure is silence.
            { isUnanswered: algodError.code === 'network_unavailable' },
        ),
    }
}
