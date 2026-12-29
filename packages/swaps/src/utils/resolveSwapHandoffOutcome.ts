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

import type {
    ChainScope,
    ChainSubmissionData,
} from '@perawallet/wallet-core-chain-contract'
import { logger, toError, type Nullable } from '@perawallet/wallet-core-shared'
import {
    completeMultisigHandoff,
    deriveSubmissionAttemptFromBytes,
    handoffDeviceIdOf,
    isUnknownOutcomeError,
    SubmissionError,
    type TerminalHandoffOutcome,
} from '@perawallet/wallet-core-signing'
import { swapFunnel } from '../analytics'
import { SwapPartlySentError } from '../errors'
import type { ReportSwapOrderFn } from '../execution/types'
import type { SwapHandoffRecord, SwapOrderReport } from '../models'
import { swapGroupFailureOf } from './swapGroupFailureOf'

export type CosignSubmissionAttemptParams = {
    scope: ChainScope
    txIds: string[]
    flow: 'cosign'
    intentKey: { kind: 'cosign'; signRequestId: string; swapId?: string }
    /**
     * The multisig account the group spends from. Without it no sender-scoped
     * guard can match a cosign row, which is what let a re-proposed
     * shared-account swap past the rebuild guard entirely.
     */
    sender?: string
    chainData?: ChainSubmissionData
}

/**
 * Side-effecting collaborators the swap-handoff resolution needs. Injected so
 * the orchestration stays a pure function of its inputs and is unit testable
 * without React, algod, or the multisig API.
 */
export type SwapHandoffResolutionDeps = {
    /** Submit one atomic group's ordered raw signed bytes to algod → txIds. */
    submitGroup: (rawSignedTransactions: Uint8Array[]) => Promise<string[]>
    /**
     * Durable pre-POST ledger row for one cosign group. Returns the row id so
     * the group's outcome (unknown / failed) can be marked against it.
     */
    recordSubmissionAttempt: (
        params: CosignSubmissionAttemptParams,
    ) => Promise<string>
    /** Mark the group's ledger row open (no node verdict) for reconciliation. */
    markSubmissionUnknown: (id: string) => Promise<void>
    /** Mark the group's ledger row definitively failed. */
    markSubmissionFailed: (id: string) => Promise<void>
    /** base64 → raw bytes (for the persisted pre-signed slot transactions). */
    decodeBase64: (base64: string) => Uint8Array
    /**
     * Persist the submitted marker (tx ids) on the handoff record the moment
     * algod accepts, so a crash before cleanup can't re-submit on relaunch, or
     * with `isUnknown` when the submit got no answer.
     */
    markSubmitted: (txIds: string[], options: { isUnknown: boolean }) => void
    reportOrder: ReportSwapOrderFn
    /** Best-effort: tell the backend the wallet submitted, so it won't broadcast. */
    markConfirmed: (input: {
        scope: ChainScope
        deviceId: string
        signRequestIds: string[]
    }) => Promise<void>
    /** Drop the handoff from the persisted store once terminally resolved. */
    removeHandoff: (signRequestId: string) => void
    /**
     * Surface a terminal failure to the user as a localized toast. The resolver
     * runs app-wide (and on launch), so this is the proposer's only feedback
     * that a co-signed swap failed — the "Submitting…" sheet otherwise gives no
     * reason. Algod errors are mapped to a friendly message by the caller.
     */
    reportError: (error: unknown) => void
    /**
     * Best-effort: cancel the still-live multisig sign-request (a proposer
     * decline) so the pending-signatures sheet / inbox go terminal instead of
     * lingering on "Submitting…" until expiry. The backend may refuse a decline
     * once threshold is met, so a failure here is swallowed — the swap is still
     * marked failed and the user is still notified.
     */
    declineSignRequest: (signRequestId: string) => Promise<void>
}

/**
 * Interleaves a group's pre-signed slots with the assembled multisig bytes,
 * in submission order. Throws if a to-sign slot has no assembled counterpart
 * (a backend/assembly bug — never submit a partial group).
 */
const buildGroupBytes = (
    plan: SwapHandoffRecord['plan'][number],
    assembledBytes: Uint8Array[],
    decodeBase64: SwapHandoffResolutionDeps['decodeBase64'],
): Uint8Array[] =>
    plan.slots.map(slot => {
        if (slot.kind === 'preSigned') {
            return decodeBase64(slot.signedTxnBase64)
        }
        const assembled = assembledBytes[slot.flatIndex]
        if (!assembled) {
            throw new Error(
                `Missing assembled signature for slot ${slot.flatIndex}`,
            )
        }
        return assembled
    })

/**
 * Marks a group's ledger row open on an unknown-outcome throw and failed on
 * any definitive throw. Best-effort — the reconciler settles open rows
 * regardless of status, so a marker write must not mask the submit error.
 */
const markAttemptOutcome = async (
    attemptId: Nullable<string>,
    error: unknown,
    deps: SwapHandoffResolutionDeps,
): Promise<void> => {
    if (attemptId === null) return
    try {
        if (
            error instanceof SubmissionError &&
            error.classification === 'unknown-outcome'
        ) {
            await deps.markSubmissionUnknown(attemptId)
        } else {
            await deps.markSubmissionFailed(attemptId)
        }
    } catch (markError) {
        logger.warn('resolveSwapHandoffOutcome: attempt marker write failed', {
            error: toError(markError).message,
        })
    }
}

/**
 * Completes a shared-account swap once the co-signer's signatures have been
 * collected (or fails it cleanly on decline / expiry / error).
 *
 * A swap adapter over the shared {@link completeMultisigHandoff}: that owns the
 * completion sequence and its error-handling discipline (submit → record →
 * mark-confirmed, decline-on-failure, cleanup, best-effort side effects); this
 * supplies only the swap-specific bits — interleaving the persisted pre-signed
 * slots with the assembled composite-multisig bytes, writing a submission-ledger
 * row per group before each algod POST (so the reconciler can settle an
 * unknown-outcome group), and mapping outcomes to the swap's backend status
 * (`in_progress` with txIds / `cancelled` / `failed`).
 */
export const resolveSwapHandoffOutcome = async ({
    outcome,
    record,
    deps,
}: {
    outcome: TerminalHandoffOutcome
    record: SwapHandoffRecord
    deps: SwapHandoffResolutionDeps
}): Promise<void> => {
    const { signRequestId, swapIdStr, plan } = record
    // After any group lands, the router settles the order from the chain.
    let hasBroadcast = false

    await completeMultisigHandoff(record.scope.chainId, {
        outcome,
        // A crash-recovered record that already landed on chain: the shared
        // orchestrator replays the post-submit tail instead of re-submitting.
        // Ids of a submit that got no answer prove nothing landed.
        alreadySubmittedTxIds: record.submission?.isUnknown
            ? undefined
            : record.submission?.txIds,
        deps: {
            recordSubmitted: deps.markSubmitted,
            // Interleave each group's pre-signed slots with the assembled
            // bytes and submit, collecting the resulting txIds in order. A
            // missing assembled slot throws here → the shared orchestrator
            // treats it as a terminal submission failure (no partial group).
            submit: async assembledBytes => {
                const txIds: string[] = []
                let failedIndex = 0
                try {
                    for (const [index, group] of plan.entries()) {
                        failedIndex = index
                        const groupBytes = buildGroupBytes(
                            group,
                            assembledBytes,
                            deps.decodeBase64,
                        )
                        if (groupBytes.length === 0) continue
                        const derived = deriveSubmissionAttemptFromBytes(
                            record.scope.chainId,
                            groupBytes,
                        )
                        let attemptId: Nullable<string> = null
                        if (derived.txIds.length > 0) {
                            attemptId = await deps.recordSubmissionAttempt({
                                scope: record.scope,
                                txIds: derived.txIds,
                                flow: 'cosign',
                                intentKey: {
                                    kind: 'cosign',
                                    signRequestId,
                                    swapId: swapIdStr,
                                },
                                sender: record.multisigAddress,
                                chainData: derived.chainData,
                            })
                        }
                        try {
                            const ids = await deps.submitGroup(groupBytes)
                            hasBroadcast = true
                            txIds.push(...ids)
                        } catch (error) {
                            await markAttemptOutcome(attemptId, error, deps)
                            // An unknown-outcome failure on a later group must
                            // carry the earlier groups' txids too — the retained
                            // handoff records the union so reconciliation matches
                            // every group that may have landed.
                            if (
                                error instanceof SubmissionError &&
                                error.classification === 'unknown-outcome'
                            ) {
                                throw new SubmissionError(
                                    [...new Set([...txIds, ...error.txIds])],
                                    error.classification,
                                    error.nodeError,
                                )
                            }
                            throw error
                        }
                    }
                } catch (error) {
                    if (!hasBroadcast || isUnknownOutcomeError(error)) {
                        throw error
                    }
                    const failure = swapGroupFailureOf(plan, failedIndex)
                    if (failure === 'nothing-moved') throw error
                    if (failure === 'partly-sent') {
                        throw new SwapPartlySentError(txIds, toError(error))
                    }
                    logger.warn('[swap] Pera fee not sent after the swap', {
                        orderId: swapIdStr,
                        error: toError(error).message,
                    })
                }
                return txIds
            },
            markConfirmed: () =>
                deps.markConfirmed({
                    scope: record.scope,
                    deviceId: handoffDeviceIdOf(record),
                    signRequestIds: [signRequestId],
                }),
            decline: () => deps.declineSignRequest(signRequestId),
            removeHandoff: () => deps.removeHandoff(signRequestId),
            reportError: deps.reportError,
            onSubmitted: async txIds => {
                // A replay of an earlier submission may never have landed.
                if (!record.submission) swapFunnel.lateCompleted(swapIdStr)
                const report = sentSwapReportOf(record, txIds)
                if (report) {
                    await deps.reportOrder({ orderId: swapIdStr, report })
                }
            },
            onSoftRejected: async reason => {
                swapFunnel.lateFailed(swapIdStr, 'signing', reason)
                await deps.reportOrder({
                    orderId: swapIdStr,
                    report: { status: 'cancelled' },
                })
            },
            onFailed: async () => {
                swapFunnel.lateFailed(
                    swapIdStr,
                    'submission',
                    'submission_failed',
                )
                if (hasBroadcast) return
                await deps.reportOrder({
                    orderId: swapIdStr,
                    report: { status: 'cancelled' },
                })
            },
        },
    })
}

/**
 * The `sent` report for the tx ids the handoff's groups produced, in plan
 * order. Null for a record from before the router: it has no step labels, and
 * its id was never a router order.
 */
export const sentSwapReportOf = (
    record: SwapHandoffRecord,
    txIds: string[],
): Nullable<SwapOrderReport> => {
    const transactions: Extract<
        SwapOrderReport,
        { status: 'sent' }
    >['transactions'] = []
    let offset = 0
    for (const group of record.plan) {
        if (group.purpose === undefined) return null
        for (const txHash of txIds.slice(offset, offset + group.slots.length)) {
            transactions.push({
                scope: record.scope,
                txHash,
                purpose: group.purpose,
            })
        }
        offset += group.slots.length
    }
    return { status: 'sent', transactions }
}
