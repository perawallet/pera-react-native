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

import type { AlgorandClient } from '@algorandfoundation/algokit-utils'
import type { SignedTransaction } from '@perawallet/wallet-core-chain-contract'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    openDatabaseSession,
    type Database,
    type DatabaseSession,
} from '@perawallet/wallet-core-database'
import {
    SubmissionError,
    markSubmissionUnknown,
    recordSubmissionAttempt,
    resolveSubmissionAttempt,
    type IntentKey,
    type SubmissionFlow,
    type SubmitAndAutoRefreshOptions,
} from '@perawallet/wallet-core-signing'
import { submitSignedTransactionGroup } from './submitSignedTransactionGroup'
import type {
    AlgokitClientInterface,
    EncodeSignedTransactionsFn,
} from './types'
import { extractAffectedWalletAddresses } from './extractAffectedWalletAddresses'
import { getOnConfirmedHandler } from './onConfirmedRegistry'
import {
    algorandSubmissionChainData,
    probeSubmissionAttempt,
    toRound,
    type SubmissionProbeClient,
} from '../submission-ledger'
import { isAlgodError } from '../../blockchain'
import { algorandAddressOf } from '../../accounts/vocabulary'
import {
    decodeSignedTransaction,
    encodeSignedTransaction,
} from '../../blockchain/utils/transact'
import {
    CONFIRMATION_ROUNDS_TO_WAIT,
    LANDING_CHECK_ROUNDS_TO_WAIT,
    waitForAlgodConfirmation,
} from './waitForAlgodConfirmation'
import { algorandScope, type AlgorandNetworkId } from '../../network-id'
import type { PeraSignedTransaction } from '../../blockchain/models/algosdk-shapes'

const VERIFY_ATTEMPTS = 2
const VERIFY_RETRY_DELAY_MS = 2000

const defaultSleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

/** Past a wipe, nothing here may ask about, log or refresh what was sent. */
const isOver = (session: DatabaseSession): boolean => {
    try {
        session.assertOpen()
        return false
    } catch {
        return true
    }
}

/**
 * Inputs for the testable core helper.
 */
export interface SubmitAndAutoRefreshCoreInput {
    algokit: AlgokitClientInterface
    encodeSignedTransactions: EncodeSignedTransactionsFn
    /**
     * Awaits chain confirmation for the given txId. Implementations should
     * resolve once the round is final and reject on timeout / network error.
     */
    waitForConfirmation: (txId: string) => Promise<void>
    /**
     * Short-window "did it land?" probe used only after an unknown-outcome
     * submit failure. Resolve = the transaction is confirmed on-chain;
     * reject = not found within the window (or the chain is unreachable).
     */
    verifyTxnLanded: (txId: string) => Promise<void>
    /** Injectable delay between verification attempts (tests). */
    sleep?: (ms: number) => Promise<void>
    walletAddresses: readonly string[]
    network: AlgorandNetworkId
    /**
     * Invoked after confirmation with the wallet-held addresses that
     * participated in the submitted group. Not invoked if confirmation
     * fails or no wallet-held addresses are involved.
     */
    onConfirmed: (
        affectedAddresses: string[],
        network: AlgorandNetworkId,
    ) => void | Promise<void>
    signedTxns: readonly PeraSignedTransaction[]
    /**
     * Submission-ledger metadata. The ledger row is written
     * before the POST and resolved on the definitive outcome; with no
     * metadata the row is written with the generic flow (best-effort txid
     * match only). `db` defaults to the app singleton — injectable for tests.
     */
    ledger?: {
        flow: SubmissionFlow
        intentKey?: IntentKey
        sender?: string
    }
    db?: Database
}

/**
 * Pure orchestrator: submits the group, returns immediately with txIds, and
 * spawns a fire-and-forget background task that awaits chain confirmation
 * and then invokes `onConfirmed` with the wallet-held addresses involved.
 *
 * - The returned promise resolves the moment algod accepts the submission.
 *   Confirmation latency is never on the user's signing-UX critical path.
 * - Confirmation timeouts and other background errors are swallowed and
 *   logged. Periodic sync is the safety net.
 *
 * Quantum (Falcon) groups are not special-cased here: a PQ-signed
 * transaction is just a `PeraSignedTransaction` with `pqsig` set, so
 * `encodeSignedTransaction` emits the node-ready bytes the same way it does
 * for any other transaction, and a quantum-signed group broadcasts through
 * the same path. It therefore reaches the chain only on a `pqsig`-capable
 * node: public networks and a default LocalNet reject `pqsig` at submit. See
 * `pnpm localnet:quantum-check` for the node image and genesis that accept it.
 *
 * Exposed primarily for unit testing — call sites use {@link submitAndAutoRefresh}.
 */
export const submitAndAutoRefreshCore = async (
    input: SubmitAndAutoRefreshCoreInput,
): Promise<{ txIds: string[] }> => {
    const session = openDatabaseSession()
    let txIds: string[]
    const attemptId = await recordLedgerRow(input)
    try {
        txIds = await submitSignedTransactionGroup(
            input.algokit,
            input.encodeSignedTransactions,
            [...input.signedTxns],
        )
    } catch (submitError) {
        const expiry = await probeExpired(input, submitError, session)
        const error =
            expiry && expiry.outcome !== 'failed' ? expiry.unknown : submitError
        // A submit failure with no node verdict is ambiguous: the bytes may
        // already be in the pool (lost response, timeout). Check the chain
        // before letting "failed" propagate — this is exactly the case where
        // the report would be a lie.
        if (
            !(error instanceof SubmissionError) ||
            error.classification !== 'unknown-outcome' ||
            error.txIds.length === 0
        ) {
            // A node rejection is definitive — the bytes are not on chain.
            // Any other failure keeps the row open for the reconciler.
            if (
                attemptId !== null &&
                error instanceof SubmissionError &&
                error.classification === 'rejected-by-node'
            ) {
                await runLedgerBestEffort(() =>
                    resolveSubmissionAttempt({
                        db: input.db,
                        id: attemptId,
                        status: 'failed',
                    }),
                )
            }
            throw error
        }
        // Unknown outcome: the group may still land — leave the row open so
        // a reconnect can settle it without a rebuild-induced double spend.
        if (attemptId !== null) {
            await runLedgerBestEffort(() =>
                markSubmissionUnknown({ db: input.db, id: attemptId }),
            )
        }
        const landed = expiry
            ? expiry.outcome === 'confirmed'
            : await verifyLandedWithRetries(input, error.txIds[0]!, session)
        if (!landed) throw error
        if (attemptId !== null) {
            await runLedgerBestEffort(() =>
                resolveSubmissionAttempt({
                    db: input.db,
                    id: attemptId,
                    status: 'confirmed',
                }),
            )
        }
        txIds = error.txIds
    }

    void backgroundConfirmAndRefresh(input, txIds, attemptId, session)

    return { txIds }
}

/**
 * Writes the durable submission-attempt row before the POST.
 * Txids and the validity window come from the decoded signed txns — no chain
 * round-trip — and the row is skipped only when no txid can be derived.
 */
const recordLedgerRow = async (
    input: SubmitAndAutoRefreshCoreInput,
): Promise<Nullable<string>> => {
    const txIds = input.signedTxns
        .map(signed => signed.txn.txID?.())
        .filter(Boolean)
    if (txIds.length === 0) return null

    const firstTxn = input.signedTxns[0]?.txn
    let attemptId: Nullable<string> = null
    await runLedgerBestEffort(async () => {
        attemptId = await recordSubmissionAttempt({
            db: input.db,
            scope: algorandScope(input.network),
            txIds,
            flow: input.ledger?.flow ?? 'generic',
            intentKey: input.ledger?.intentKey,
            // Fall back to the group's first sender so generic flows still
            // scope their pending history row to the right account.
            sender: input.ledger?.sender ?? firstTxn?.sender?.toString(),
            chainData: algorandSubmissionChainData(
                toRound(firstTxn?.lastValid),
            ),
        })
    })
    return attemptId
}

/**
 * The ledger is a safety net: a local-write failure must never block the
 * submit itself (the same best-effort discipline as markConfirmed).
 */
const runLedgerBestEffort = async (run: () => Promise<void>): Promise<void> => {
    try {
        await run()
    } catch (error) {
        logger.warn('submission ledger operation failed (non-fatal)', {
            error,
        })
    }
}

/**
 * An expiry refuses these bytes now, not an earlier send of them: algod checks
 * the round window before it looks for a copy already in the ledger. Asks the
 * chain instead. `undefined` when the failure is not an expiry.
 */
const probeExpired = async (
    input: SubmitAndAutoRefreshCoreInput,
    error: unknown,
    session: DatabaseSession,
): Promise<
    Optional<{
        outcome: Awaited<ReturnType<typeof probeSubmissionAttempt>>
        unknown: SubmissionError
    }>
> => {
    if (!(error instanceof SubmissionError) || error.txIds.length === 0) {
        return undefined
    }
    const { txIds, nodeError } = error
    if (!isAlgodError(nodeError, 'expired_txn')) return undefined
    const { currentRound, lastValid } = nodeError.params
    // Refused for being too early, so it can't have landed before.
    if (
        currentRound !== undefined &&
        lastValid !== undefined &&
        currentRound <= lastValid
    ) {
        return undefined
    }

    const unknown = new SubmissionError(txIds, 'unknown-outcome', nodeError)
    try {
        const outcome = await probeSubmissionAttempt(
            {
                txIds,
                chainData:
                    algorandSubmissionChainData(toRound(lastValid)) ?? null,
            },
            // The same narrowing of the runtime AlgorandClient as below.
            input.algokit as unknown as SubmissionProbeClient,
        )
        return { outcome, unknown }
    } catch (cause) {
        if (!isOver(session)) {
            logger.warn(
                'submitAndAutoRefresh: expired submission probe failed',
                { error: cause, txIds },
            )
        }
        return { outcome: null, unknown }
    }
}

const verifyLandedWithRetries = async (
    input: SubmitAndAutoRefreshCoreInput,
    txId: string,
    session: DatabaseSession,
): Promise<boolean> => {
    const sleep = input.sleep ?? defaultSleep
    for (let attempt = 1; attempt <= VERIFY_ATTEMPTS; attempt++) {
        try {
            await input.verifyTxnLanded(txId)
            if (isOver(session)) return true
            logger.info(
                'submitAndAutoRefresh: unknown-outcome submission verified as landed',
                { txId },
            )
            return true
        } catch (error) {
            if (isOver(session)) return false
            logger.warn(
                'submitAndAutoRefresh: post-error landing verification attempt failed',
                { error, txId, attempt },
            )
        }
        if (attempt < VERIFY_ATTEMPTS) {
            await sleep(VERIFY_RETRY_DELAY_MS)
            if (isOver(session)) return false
        }
    }
    return false
}

const backgroundConfirmAndRefresh = async (
    input: SubmitAndAutoRefreshCoreInput,
    txIds: string[],
    attemptId: Nullable<string>,
    session: DatabaseSession,
): Promise<void> => {
    if (txIds.length === 0 || isOver(session)) return

    try {
        await input.waitForConfirmation(txIds[0]!)
    } catch (error) {
        if (isOver(session)) return
        logger.warn(
            'submitAndAutoRefresh: confirmation wait failed; relying on periodic sync',
            { error, txIds },
        )
        // The ledger row stays open — the reconciler owns settlement.
        return
    }

    if (attemptId !== null) {
        await runLedgerBestEffort(() =>
            resolveSubmissionAttempt({
                db: input.db,
                id: attemptId,
                status: 'confirmed',
            }),
        )
    }

    const transactions = input.signedTxns.map(s => s.txn)
    const affected = extractAffectedWalletAddresses(
        transactions,
        input.walletAddresses,
    )
    if (affected.length === 0 || isOver(session)) return

    try {
        await input.onConfirmed(affected, input.network)
    } catch (error) {
        logger.warn('submitAndAutoRefresh: onConfirmed handler failed', {
            error,
        })
    }
}

/**
 * Drop-in replacement for {@link submitSignedTransactionGroup} that, after
 * algod accepts the submission, additionally awaits chain confirmation in
 * the background and triggers a targeted balance + transaction refresh for
 * any wallet-held address that participated in the group.
 *
 * Returns immediately with the txIds — confirmation latency is never on
 * the user's signing-UX critical path. Confirmation timeouts and refresh
 * failures are swallowed and logged; the periodic sync is the safety net.
 *
 * Callers outside the broadcaster reach it through `submitAndAutoRefresh` in
 * `@perawallet/wallet-core-signing`, never directly.
 */
export const submitAndAutoRefresh = async (
    // The network `algokit` points at; the selected one may have moved on since signing.
    network: AlgorandNetworkId,
    algokit: AlgokitClientInterface,
    encodeSignedTransactions: EncodeSignedTransactionsFn,
    signedTxns: PeraSignedTransaction[],
    options?: SubmitAndAutoRefreshOptions,
): Promise<string[]> => {
    const accounts = useAccountsStore.getState().accounts
    const walletAddresses = accounts.flatMap(a => algorandAddressOf(a) ?? [])

    const { txIds } = await submitAndAutoRefreshCore({
        algokit,
        encodeSignedTransactions,
        waitForConfirmation: txId =>
            // The runtime instance is always an AlgorandClient whose
            // .client.algod is the SDK AlgodClient; the cast bridges the
            // intentionally-narrow AlgokitClientInterface used for testing.
            waitForAlgodConfirmation(
                algokit as unknown as AlgorandClient,
                txId,
                CONFIRMATION_ROUNDS_TO_WAIT,
            ),
        verifyTxnLanded: txId =>
            waitForAlgodConfirmation(
                algokit as unknown as AlgorandClient,
                txId,
                LANDING_CHECK_ROUNDS_TO_WAIT,
            ),
        walletAddresses,
        network,
        onConfirmed: (addresses, networkAtSubmission) => {
            const handler = getOnConfirmedHandler()
            return handler?.(addresses, algorandScope(networkAtSubmission))
        },
        signedTxns,
        ledger: {
            flow: options?.flow ?? 'generic',
            intentKey: options?.intentKey,
            sender: options?.sender,
        },
    })

    return txIds
}

/**
 * {@link submitAndAutoRefresh} for wire-encoded signed transactions. They are
 * decoded only for the ledger and the refresh; the node gets the bytes as
 * given, since re-encoding a signature another encoder made can change them.
 */
export const submitSignedAndAutoRefresh = (
    network: AlgorandNetworkId,
    algokit: AlgokitClientInterface,
    signed: SignedTransaction[],
    options?: SubmitAndAutoRefreshOptions,
): Promise<string[]> => {
    const decoded: PeraSignedTransaction[] = signed.map(({ bytes }) =>
        decodeSignedTransaction(bytes),
    )
    const bytesOf = new Map(
        decoded.map((transaction, index) => [transaction, signed[index].bytes]),
    )
    return submitAndAutoRefresh(
        network,
        algokit,
        transactions =>
            transactions.map(
                transaction =>
                    bytesOf.get(transaction) ??
                    encodeSignedTransaction(transaction),
            ),
        decoded,
        options,
    )
}
