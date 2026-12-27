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

import { useCallback, useEffect, useMemo } from 'react'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    selectChainNetworkId,
    useNetworkStore,
} from '@perawallet/wallet-core-chain-shared'
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeviceIdLookup } from '@perawallet/wallet-core-device'
import {
    AppError,
    decodeFromBase64,
    ErrorCategory,
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    addSignature,
    getSignRequestsWithSignatures,
    getSignRequestsWithSignaturesQueryKey,
    useMarkSignRequestsConfirmedMutation,
    type SignRequestResponse,
} from '@perawallet/wallet-core-multisig'
import {
    classifyHandoffPoll,
    getSubmissionAttemptsByTxIds,
    handoffDeviceIdOf,
    markSubmissionUnknown,
    OPEN_SUBMISSION_STATUSES,
    recordSubmissionAttempt,
    resolveSubmissionAttempt,
    setSubmissionSettledHandler,
    STALE_OPEN_ATTEMPT_MS,
    useHandoffResolver,
    type SubmissionAttempt,
    type SubmissionStatus,
    type TerminalHandoffOutcome,
} from '@perawallet/wallet-core-signing'
import { swapFunnel } from '../analytics'
import { reportSwapOrder } from '../api'
import { submitCosignedSwapGroup, swapChainAdapters } from '../chain-adapter'
import type { SwapHandoffRecord, SwapOrderReport } from '../models'
import { useSwapHandoffStore } from '../store'
import { resolveSwapHandoffOutcome, sentSwapReportOf } from '../utils'

/** Stable accessors (module-level so the core's filter memo isn't busted). */
const handoffKey = (handoff: SwapHandoffRecord): string => handoff.signRequestId

const handoffExpiresAt = (detail: SignRequestResponse): Nullable<number> => {
    const expiresAt = new Date(detail.expected_expire_datetime).getTime()
    return Number.isNaN(expiresAt) ? null : expiresAt
}

const handoffRegisteredAt = (handoff: SwapHandoffRecord): number =>
    handoff.registeredAt

export type SettleCosignAttemptDeps = {
    markConfirmed: (input: {
        scope: ChainScope
        deviceId: string
        signRequestIds: string[]
    }) => Promise<void>
    reportOrder: (input: {
        scope: ChainScope
        orderId: string
        report: SwapOrderReport
    }) => Promise<unknown>
    removeHandoff: (signRequestId: string) => void
}

/**
 * Groups go out in order and stop at the first with no answer, so while the
 * outcome is unknown only the last id belongs to the group still in doubt.
 */
const isSettledBy = (
    { submission }: SwapHandoffRecord,
    settledTxIds: ReadonlySet<string>,
): boolean => {
    if (!submission) return false
    const decisive = submission.isUnknown
        ? submission.txIds.slice(-1)
        : submission.txIds
    return decisive.some(id => settledTxIds.has(id))
}

/**
 * Replays the post-submit tail for retained cosign handoffs once the
 * reconciler settles a submission attempt. Matching is by the handoff's
 * recorded tx ids intersecting the settled group — the handoff is retained
 * after an unknown-outcome submit precisely so this path can finish it.
 */
export const settleCosignAttempt = async (
    handoffs: Record<string, SwapHandoffRecord>,
    settled: ChainScope,
    txIds: string[],
    status: 'confirmed' | 'failed',
    deps: SettleCosignAttemptDeps,
): Promise<void> => {
    const settledTxIds = new Set(txIds)
    const settledScopeKey = toScopeKey(settled)
    const matching = Object.values(handoffs).filter(
        handoff =>
            toScopeKey(handoff.scope) === settledScopeKey &&
            isSettledBy(handoff, settledTxIds),
    )

    for (const record of matching) {
        if (status === 'confirmed') {
            // One landed group of several is not a completed swap, and a group
            // that was never sent is missing from the recorded ids.
            const sentTxIds = record.submission?.txIds ?? []
            const plannedCount = record.plan.reduce(
                (count, group) => count + group.slots.length,
                0,
            )
            if (
                sentTxIds.length === plannedCount &&
                sentTxIds.every(id => settledTxIds.has(id))
            ) {
                swapFunnel.lateCompleted(record.swapIdStr)
            }
            await runBestEffort(
                () =>
                    deps.markConfirmed({
                        scope: record.scope,
                        deviceId: handoffDeviceIdOf(record),
                        signRequestIds: [record.signRequestId],
                    }),
                'mark-confirmed',
            )
            const report = sentSwapReportOf(
                record,
                record.submission?.txIds ?? txIds,
            )
            if (report) {
                await runBestEffort(
                    () =>
                        deps.reportOrder({
                            scope: record.scope,
                            orderId: record.swapIdStr,
                            report,
                        }),
                    'order report',
                )
            }
        } else {
            swapFunnel.lateFailed(record.swapIdStr, 'submission', 'reverted')
            // The poll detail isn't available at settle time, so the proposer
            // address needed to decline can't be derived — skip the decline
            // rather than cancelling with an incomplete payload.
            logger.warn(
                'swap cosign settle: skipping decline (no proposer address at settle time)',
                { signRequestId: record.signRequestId },
            )
            // Broadcast but never landed: the router settles that from the chain.
        }
        deps.removeHandoff(record.signRequestId)
    }
}

export type SettleUnknownHandoffDeps = SettleCosignAttemptDeps & {
    /** Every ledger row, open or settled, that holds one of the ids. */
    readAttempts: (
        scope: ChainScope,
        txIds: string[],
    ) => Promise<Pick<SubmissionAttempt, 'status' | 'txIds' | 'chainData'>[]>
}

/**
 * Finishes a handoff whose submit got no answer when the reconciler's settle
 * never reached it: from the verdict the ledger kept for its last group, or as
 * failed once no row is left that could deliver one.
 */
export const settleUnknownHandoff = async (
    record: SwapHandoffRecord,
    deps: SettleUnknownHandoffDeps,
    now: number = Date.now(),
): Promise<void> => {
    const { submission } = record
    if (!submission?.isUnknown) return
    const decisive = submission.txIds.slice(-1)
    const attempts = await deps.readAttempts(record.scope, decisive)
    const settle = (status: 'confirmed' | 'failed', txIds: string[]) =>
        settleCosignAttempt(
            { [record.signRequestId]: record },
            record.scope,
            txIds,
            status,
            deps,
        )

    const confirmed = attempts.find(attempt => attempt.status === 'confirmed')
    if (confirmed) return settle('confirmed', confirmed.txIds)
    const open = attempts.filter(attempt =>
        OPEN_SUBMISSION_STATUSES.includes(attempt.status),
    )
    // The reconciler can still prove such a row, and calls the handler then.
    if (open.some(attempt => attempt.chainData !== null)) return
    if (attempts.length > open.length) return settle('failed', decisive)
    if (now - submission.submittedAt <= STALE_OPEN_ATTEMPT_MS) return
    // No row can ever say: nothing is reported, the router reads the chain.
    swapFunnel.lateFailed(record.swapIdStr, 'submission', 'unknown')
    deps.removeHandoff(record.signRequestId)
}

const ALL_SUBMISSION_STATUSES: readonly SubmissionStatus[] = [
    ...OPEN_SUBMISSION_STATUSES,
    'confirmed',
    'failed',
    'replaced',
]

/**
 * Sign requests a resolve, a settle or the ledger read is finishing. Two at
 * once would report one swap twice, and a settle that ran while a submit is
 * still waiting would find no tx ids to match and be lost.
 */
const busyHandoffs = new Set<string>()

class SwapSettleDeferredError extends AppError {
    constructor() {
        super('A swap handoff on this network is still being finished.', {
            category: ErrorCategory.TRANSACTIONS,
            recoverable: true,
        })
        this.name = 'SwapSettleDeferredError'
    }
}

const runBestEffort = async (
    run: () => Promise<unknown>,
    label: string,
): Promise<void> => {
    try {
        await run()
    } catch (error) {
        logger.warn('Swap cosign settle step failed (non-fatal)', {
            step: label,
            error: toError(error).message,
        })
    }
}

export type UseSwapCosignResolverArgs = {
    /** Polling pauses when false (e.g. app backgrounded — iOS suspends timers). */
    isAppActive: boolean
    /**
     * Surface a terminal failure to the user. Injected from the app layer
     * (e.g. the error-toast dispatcher) so this hook stays free of UI deps.
     */
    reportError: (error: unknown) => void
}

/**
 * Completes shared-account (multisig) swaps once the co-signer has signed.
 *
 * The swap analogue of `useWalletConnectHandoffResolver`: a thin adapter over
 * the shared {@link useHandoffResolver}. It sources handoffs from the
 * **persisted** store (so a swap co-signed while the proposer's app was closed
 * is finished on next launch — iOS can't keep a background service alive the
 * way Android does), drives only the handoffs on their chain's selected network
 * (submission must never target the wrong node after a network switch — others
 * wait until the user switches back), and on a terminal outcome hands off to
 * {@link resolveSwapHandoffOutcome}, which assembles the composite multisig,
 * interleaves the pre-signed slots, submits to algod, and reports swap status.
 *
 * Mounted once at the app root (the app wraps this with `AppState` →
 * `isAppActive` and an error-toast → `reportError`).
 */
export const useSwapCosignResolver = ({
    isAppActive,
    reportError,
}: UseSwapCosignResolverArgs): void => {
    const deviceIdOf = useDeviceIdLookup()
    const { markConfirmed } = useMarkSignRequestsConfirmedMutation()
    // A primitive, so the filter below re-runs only when some swap chain's
    // selected network changes. Its entries are `chainId:networkId`.
    const selectedNetworks = useNetworkStore(state =>
        swapChainAdapters
            .list()
            .map(
                ({ chainId }) =>
                    `${chainId}:${selectChainNetworkId(state, chainId)}`,
            )
            .join(),
    )

    const handoffsMap = useSwapHandoffStore(s => s.handoffs)
    const markHandoffSubmitted = useSwapHandoffStore(
        s => s.markHandoffSubmitted,
    )
    const removeHandoff = useSwapHandoffStore(s => s.removeHandoff)

    const handoffs = useMemo(() => {
        const selected = new Set(selectedNetworks.split(','))
        return Object.values(handoffsMap).filter(
            handoff =>
                // Polling one would finish it as sent, or expire it, while the
                // group can still go either way.
                !handoff.submission?.isUnknown &&
                selected.has(
                    `${handoff.scope.chainId}:${handoff.scope.networkId}`,
                ),
        )
    }, [handoffsMap, selectedNetworks])

    const poll = useCallback(
        (handoff: SwapHandoffRecord) => ({
            queryKey: getSignRequestsWithSignaturesQueryKey(
                handoff.scope,
                handoff.signRequestId,
            ),
            queryFn: (): Promise<SignRequestResponse[]> =>
                getSignRequestsWithSignatures(handoff.scope, {
                    device_id: handoffDeviceIdOf(handoff),
                    proposed_sign_request_ids: [handoff.signRequestId],
                }),
            select: (data: SignRequestResponse[]) =>
                data.find(item => item.id === handoff.signRequestId),
            enabled:
                isAppActive &&
                !!(deviceIdOf(deploymentOf(handoff.scope)) ?? handoff.deviceId),
        }),
        [deviceIdOf, isAppActive],
    )

    const classify = useCallback(
        (detail: SignRequestResponse, handoff: SwapHandoffRecord) => {
            // Crash-recovered record whose group already landed on chain: skip
            // classification entirely — no signature re-verification, and no
            // stall if the backend has pruned payloads or moved the request to
            // a post-submit status. The resolver's already-submitted branch
            // ignores the outcome (and these empty bytes) and just replays the
            // post-submit tail.
            if (handoff.submission) {
                return Promise.resolve({
                    kind: 'ready' as const,
                    assembledBytes: [],
                })
            }
            return classifyHandoffPoll(detail, {
                scope: handoff.scope,
                multisigAddress: handoff.multisigAddress,
                msigMetadata: handoff.msigMetadata,
                expectedRawTransactionsBase64:
                    handoff.expectedRawTransactionsBase64,
            })
        },
        [],
    )

    const resolve = useCallback(
        (
            outcome: TerminalHandoffOutcome,
            handoff: SwapHandoffRecord,
            detail: Optional<SignRequestResponse>,
        ) => {
            // Proposer address from the poll — the only local participant
            // allowed to cancel the request on a terminal failure. Absent when
            // a client-side deadline fires with no poll body: the decline is
            // best-effort and simply skipped below.
            const proposerAddress = detail?.proposer_address ?? undefined

            busyHandoffs.add(handoff.signRequestId)
            return resolveSwapHandoffOutcome({
                outcome,
                record: handoff,
                deps: {
                    submitGroup: bytes =>
                        submitCosignedSwapGroup(handoff.scope, bytes),
                    markSubmitted: (txIds, options) =>
                        markHandoffSubmitted(
                            handoff.signRequestId,
                            txIds,
                            options,
                        ),
                    decodeBase64: decodeFromBase64,
                    reportOrder: ({ orderId, report }) =>
                        reportSwapOrder(orderId, report, handoff.scope),
                    markConfirmed,
                    removeHandoff,
                    reportError,
                    // Cancel the proposer's own request (decline = the final
                    // word) so the pending sheet/inbox go terminal. Best-effort:
                    // skipped only if the backend didn't echo a proposer
                    // address or there is no device id at all.
                    declineSignRequest: async (signRequestId: string) => {
                        const deviceId = handoffDeviceIdOf(handoff)
                        if (!proposerAddress || !deviceId) return
                        await addSignature(handoff.scope, signRequestId, [
                            {
                                address: proposerAddress,
                                response: 'declined',
                                device_id: deviceId,
                            },
                        ])
                    },
                    recordSubmissionAttempt: params =>
                        recordSubmissionAttempt(params),
                    markSubmissionUnknown: id => markSubmissionUnknown({ id }),
                    markSubmissionFailed: id =>
                        resolveSubmissionAttempt({ id, status: 'failed' }),
                },
            }).finally(() => busyHandoffs.delete(handoff.signRequestId))
        },
        [markConfirmed, markHandoffSubmitted, removeHandoff, reportError],
    )

    const settleDeps = useMemo(
        (): SettleUnknownHandoffDeps => ({
            markConfirmed,
            reportOrder: ({ scope, orderId, report }) =>
                reportSwapOrder(orderId, report, scope),
            removeHandoff,
            readAttempts: (scope, txIds) =>
                getSubmissionAttemptsByTxIds({
                    scope,
                    txIds,
                    statuses: ALL_SUBMISSION_STATUSES,
                }),
        }),
        [markConfirmed, removeHandoff],
    )

    useEffect(() => {
        const cosigningChains = swapChainAdapters
            .list()
            .filter(adapter => adapter.supportsCosignedSwaps)
            .map(({ chainId }) => chainId)
        for (const chainId of cosigningChains) {
            setSubmissionSettledHandler(
                chainId,
                'cosign',
                async (txIds, networkId, status) => {
                    const { handoffs: current } = useSwapHandoffStore.getState()
                    const settledScopeKey = toScopeKey({ chainId, networkId })
                    const ids = Object.values(current)
                        .filter(
                            ({ scope }) =>
                                toScopeKey(scope) === settledScopeKey,
                        )
                        .map(handoffKey)
                    // The reconciler keeps the row open and asks again.
                    if (ids.some(id => busyHandoffs.has(id))) {
                        throw new SwapSettleDeferredError()
                    }
                    ids.forEach(id => busyHandoffs.add(id))
                    try {
                        await settleCosignAttempt(
                            current,
                            { chainId, networkId },
                            txIds,
                            status,
                            settleDeps,
                        )
                    } finally {
                        ids.forEach(id => busyHandoffs.delete(id))
                    }
                },
            )
        }
        return () => {
            for (const chainId of cosigningChains) {
                setSubmissionSettledHandler(chainId, 'cosign', null)
            }
        }
    }, [settleDeps])

    useEffect(() => {
        if (!isAppActive) return
        for (const signRequestId of Object.keys(handoffsMap)) {
            if (busyHandoffs.has(signRequestId)) continue
            // Read again under the claim: a settle may have finished it since.
            const record =
                useSwapHandoffStore.getState().handoffs[signRequestId]
            if (!record?.submission?.isUnknown) continue
            busyHandoffs.add(signRequestId)
            settleUnknownHandoff(record, settleDeps)
                .catch((error: unknown) =>
                    logger.warn('swap cosign: ledger settle failed', {
                        signRequestId,
                        error: toError(error).message,
                    }),
                )
                .finally(() => busyHandoffs.delete(signRequestId))
        }
    }, [handoffsMap, isAppActive, settleDeps])

    useHandoffResolver<
        SwapHandoffRecord,
        SignRequestResponse[],
        SignRequestResponse
    >({
        handoffs,
        keyOf: handoffKey,
        poll,
        classify,
        resolve,
        expiresAtOf: handoffExpiresAt,
        registeredAtOf: handoffRegisteredAt,
    })
}
