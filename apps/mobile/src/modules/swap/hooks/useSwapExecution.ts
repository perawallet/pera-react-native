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

import { useState, useCallback, useRef } from 'react'
import { i18nKey, type I18nKey } from '@perawallet/wallet-core-chain-contract'
import { SubmissionError } from '@perawallet/wallet-core-signing'
import {
    chargesHigherFee,
    isQuoteFresh,
    isSwapQuoteOrdered,
    pickRefreshedQuote,
    readSwapPriceImpactThresholds,
    swapFunnel,
    SWAP_QUOTE_EXECUTION_MARGIN_MS,
    swapFailureStepOf,
    swapOrderRefusalOf,
    useCreateQuotesMutation,
    useExecuteSwapMutation,
    useSwapHistoryInvalidator,
    SwapDestinationNotReadyError,
    type EnsureSwapReceivable,
    type ExecuteSwapResult,
    type SwapExecutionFailure,
    type SwapExecutionProgress,
    type SwapFailureStep,
    type SwapOrderRefusal,
    type SwapQuote,
    type SwapRun,
    type SwapStopReason,
} from '@perawallet/wallet-core-swaps'
import { AssetFrozenError } from '@perawallet/wallet-core-transactions'
import { nativeAssetFor } from '@perawallet/wallet-core-assets'
import { useRemoteConfig } from '@perawallet/wallet-core-remote-config'
import {
    AppError,
    baseUnitsToDisplayUnits,
    formatNumber,
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useNodeErrorMessage } from '@hooks/useNodeErrorMessage'
import { useLanguage } from '@hooks/useLanguage'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import { resolveErrorCopy } from '@i18n/resolveErrorCopy'

export type SwapExecutionStatus =
    | 'idle'
    | 'preparing'
    | 'signing'
    | 'submitting'
    | 'updating-status'
    | 'success'
    // Shared-account swap: proposed to the backend, waiting for the co-signer.
    // The cosign resolver finishes submission asynchronously.
    | 'pending-cosign'
    // A rebuild was refused while an earlier attempt for the same swap is
    // still being verified.
    | 'verifying'
    | 'error'

export type SwapExecutionErrorPhase =
    | 'prepare'
    | 'signing'
    | 'submission'
    | 'status-update'

export type SwapExecutionError = {
    phase: SwapExecutionErrorPhase
    message: string
}

// Returned inline by `execute` so callers can branch on the outcome
// synchronously after `await`. React state (`status`, `error`) has not
// re-rendered yet at that point, so reading those fields would be stale.
export type SwapExecutionOutcome =
    // `isUnconfirmed`: broadcast, but not seen to land yet.
    | { kind: 'success'; isPaidOutLater: boolean; isUnconfirmed?: boolean }
    | { kind: 'cancelled' }
    // Shared-account swap proposed; co-signer must approve before it submits.
    | { kind: 'pending-cosign' }
    // The quote outlived its client TTL (e.g. the app sat offline between
    // quote and confirm) — the swap never executed; the caller re-quotes.
    // `isApprovalSent`: a token approval already landed, and the swap needs a
    // fresh confirm. `hasHigherFee`: the re-quote was refused because a Pera or
    // provider fee went up.
    | { kind: 'stale-quote'; isApprovalSent?: boolean; hasHigherFee?: boolean }
    // An earlier attempt for this swap is still open — no swap was signed or
    // broadcast; the user should retry once it resolves.
    | { kind: 'verifying-previous' }
    | {
          kind: 'error'
          phase: SwapExecutionErrorPhase
          message: string
          // Names the step that stopped the swap (or the honest
          // unknown-outcome headline); always set by this hook. Optional so
          // callers keep their own fallback title for outcomes they construct.
          title?: string
          // Funds already left with part of the order, so the caller must not
          // offer the same swap again.
          isPartlySent?: boolean
      }

type UseSwapExecutionResult = {
    /**
     * `prepareDestination` runs before the order exists; false, or a cancel
     * while it runs, abandons the swap with nothing created.
     */
    execute: (
        quote: SwapQuote,
        prepareDestination?: () => Promise<boolean>,
    ) => Promise<SwapExecutionOutcome>
    /**
     * Requests cancellation while preparing and returns whether the sheet
     * can close immediately. Preparing the destination can involve a separate
     * opt-in transaction, so it must settle first.
     */
    cancel: () => boolean
    status: SwapExecutionStatus
    error: Nullable<SwapExecutionError>
    txIds: string[]
    reset: () => void
}

type DisplayedFailure = { message: string; title: string }

type RefreshedQuote = { quote: Nullable<SwapQuote>; hasHigherFee: boolean }

const FAILED_TITLE_KEY_BY_STEP: Record<SwapFailureStep, I18nKey> = {
    prepare: i18nKey('swap.execution.failed_title.prepare'),
    approval: i18nKey('swap.execution.failed_title.approval'),
    swap: i18nKey('swap.execution.failed_title.swap'),
}

const ERROR_PHASE_BY_PROGRESS: Record<
    SwapExecutionProgress,
    SwapExecutionErrorPhase
> = {
    preparing: 'prepare',
    signing: 'signing',
    submitting: 'submission',
    'updating-status': 'status-update',
}

// `singleProviderBody` replaces copy that sends the user to another provider,
// which only reads true when the quote set offered one.
type FailureBody = { body: I18nKey; singleProviderBody?: I18nKey }

const BODY_BY_REFUSAL: Record<SwapOrderRefusal, FailureBody> = {
    'insufficient-balance': {
        body: i18nKey('swap.execution.order_insufficient_balance_body'),
    },
    'provider-unavailable': {
        body: i18nKey('swap.execution.provider_unavailable_body'),
    },
    'provider-declined': {
        body: i18nKey('swap.execution.provider_failed_body'),
        singleProviderBody: i18nKey(
            'swap.execution.provider_failed_single_body',
        ),
    },
}

const QUOTE_MISMATCH_BODY: FailureBody = {
    body: i18nKey('swap.execution.quote_mismatch_body'),
    singleProviderBody: i18nKey('swap.execution.quote_mismatch_single_body'),
}

const SIMULATION_REFUSED_BODY: FailureBody = {
    body: i18nKey('swap.execution.simulation_refused_body'),
    singleProviderBody: i18nKey(
        'swap.execution.simulation_refused_single_body',
    ),
}

const SIMULATION_REFUSED_AFTER_APPROVAL_BODY: FailureBody = {
    body: i18nKey('swap.execution.simulation_refused_after_approval_body'),
    singleProviderBody: i18nKey(
        'swap.execution.simulation_refused_after_approval_single_body',
    ),
}

const BELOW_MINIMUM_BODY: FailureBody = {
    body: i18nKey('swap.execution.below_minimum_body'),
    singleProviderBody: i18nKey('swap.execution.below_minimum_single_body'),
}

const BELOW_MINIMUM_AFTER_APPROVAL_BODY: FailureBody = {
    body: i18nKey('swap.execution.below_minimum_after_approval_body'),
    singleProviderBody: i18nKey(
        'swap.execution.below_minimum_after_approval_single_body',
    ),
}

const UNSUPPORTED_ORDER_BODY: FailureBody = {
    body: i18nKey('swap.execution.unsupported_order_body'),
    singleProviderBody: i18nKey('swap.execution.unsupported_order_single_body'),
}

type UseSwapExecutionOptions = {
    /** True only when the quote set had more than one provider to pick from. */
    canChooseProvider?: boolean
    /**
     * Readies the payout account when the order asks for an opt-in; without
     * it, such an order is refused.
     */
    ensureReceivable?: EnsureSwapReceivable
}

// Status is set synchronously with the returned outcome rather than derived
// from the mutation's result, which React Query publishes a macrotask later:
// callers act on the outcome immediately and must not see a stale status.
const STATUS_BY_RESULT: Record<ExecuteSwapResult['kind'], SwapExecutionStatus> =
    {
        success: 'success',
        cancelled: 'idle',
        'stale-quote': 'idle',
        'pending-cosign': 'pending-cosign',
        'verifying-previous': 'verifying',
        'user-rejected': 'error',
        failed: 'error',
    }

const hasUnknownOutcome = (failure: SwapExecutionFailure): boolean =>
    failure.reason === 'submission-failed' &&
    failure.error instanceof SubmissionError &&
    failure.error.classification === 'unknown-outcome'

const STOP_REASON_BY_RESULT: Record<
    Exclude<ExecuteSwapResult['kind'], 'success' | 'pending-cosign' | 'failed'>,
    SwapStopReason
> = {
    cancelled: 'cancelled',
    'user-rejected': 'rejected',
    'stale-quote': 'quote_expired',
    'verifying-previous': 'left',
}

const reportResult = (
    run: SwapRun,
    { routeKind }: SwapQuote,
    result: ExecuteSwapResult,
): void => {
    switch (result.kind) {
        case 'success': {
            if (routeKind === 'cross-chain') run.pending('cross_chain')
            else if (result.isPaidOutLater) run.pending('payout')
            else if (result.isUnconfirmed) run.pending('unconfirmed')
            else run.completed()
            return
        }
        case 'pending-cosign': {
            run.pending('cosign')
            return
        }
        case 'failed': {
            // An unanswered approval sent no swap.
            if (
                hasUnknownOutcome(result.failure) &&
                swapFailureStepOf(result.failure) !== 'approval'
            ) {
                run.pending('unconfirmed')
            } else run.failed(result.failure.phase, result.failure.reason)
            return
        }
        default: {
            run.stopped(STOP_REASON_BY_RESULT[result.kind])
        }
    }
}

export const useSwapExecution = ({
    canChooseProvider = false,
    ensureReceivable,
}: UseSwapExecutionOptions = {}): UseSwapExecutionResult => {
    const [status, setRenderedStatus] = useState<SwapExecutionStatus>('idle')
    const statusRef = useRef<SwapExecutionStatus>('idle')
    const [error, setError] = useState<Nullable<SwapExecutionError>>(null)
    const [txIds, setTxIds] = useState<string[]>([])

    const { t } = useLanguage()
    const { getMessage } = useNodeErrorMessage()
    const { high: highImpactThreshold } =
        readSwapPriceImpactThresholds(useRemoteConfig())
    const { handleSubmitError, playFailure } = useTransactionOutcomeHaptics()
    const { mutateAsync: executeSwap, reset: resetMutation } =
        useExecuteSwapMutation()
    const { mutateAsync: createQuotes } = useCreateQuotesMutation()
    const cancelRequestedRef = useRef(false)
    const isPreparingDestinationRef = useRef(false)
    const setStatus = useCallback((next: SwapExecutionStatus) => {
        statusRef.current = next
        setRenderedStatus(next)
    }, [])

    // Readying the destination (opt-in, sponsor call) isn't the swap router,
    // so its errors never read as a provider refusal.
    const describeDestinationFailure = useCallback(
        (error: unknown): DisplayedFailure => {
            const stepTitle = t(FAILED_TITLE_KEY_BY_STEP.prepare)
            const copy = resolveErrorCopy(error, t, stepTitle, getMessage)
            // The step title only stands in for errors that don't name their
            // own (a sponsor outage does).
            const title =
                error instanceof AppError &&
                error.metadata.titleKey !== undefined
                    ? copy.title
                    : stepTitle
            return { message: copy.body, title }
        },
        [t, getMessage],
    )

    const describeFailure = useCallback(
        (
            failure: SwapExecutionFailure,
            isApprovalSent: boolean,
        ): DisplayedFailure => {
            const stepTitle = t(
                FAILED_TITLE_KEY_BY_STEP[swapFailureStepOf(failure)],
            )
            const copyOf = (error: unknown) =>
                resolveErrorCopy(error, t, stepTitle, getMessage)
            const bodyOf = ({ body, singleProviderBody }: FailureBody) =>
                t(canChooseProvider ? body : (singleProviderBody ?? body))
            switch (failure.reason) {
                case 'asset-frozen': {
                    const copy = copyOf(new AssetFrozenError(failure.assetId))
                    return { message: copy.body, title: stepTitle }
                }
                case 'insufficient-native-balance': {
                    const nativeAsset = nativeAssetFor(failure.chainId)
                    const symbol = nativeAsset.unitName ?? ''
                    const { sign, integer, fraction } = formatNumber(
                        baseUnitsToDisplayUnits(
                            failure.shortfall,
                            nativeAsset.decimals,
                        ),
                        nativeAsset.decimals,
                        undefined,
                        0,
                    )
                    return {
                        message: t('swap.execution.insufficient_native_body', {
                            amount: `${sign}${integer}${fraction}`,
                            symbol,
                        }),
                        title: stepTitle,
                    }
                }
                // The order call reached the router, so the refusal code says
                // what to do about it; anything else keeps the generic copy.
                case 'prepare-failed': {
                    if (failure.error instanceof SwapDestinationNotReadyError) {
                        return describeDestinationFailure(failure.error.reason)
                    }
                    const refusal = swapOrderRefusalOf(failure.error)
                    return {
                        message: refusal
                            ? bodyOf(BODY_BY_REFUSAL[refusal])
                            : copyOf(failure.error).body,
                        title: stepTitle,
                    }
                }
                // Their own copy says nothing was signed, which an approval
                // already sent makes false.
                case 'quote-mismatch': {
                    return {
                        message: bodyOf(
                            isApprovalSent
                                ? BODY_BY_REFUSAL['provider-declined']
                                : QUOTE_MISMATCH_BODY,
                        ),
                        title: stepTitle,
                    }
                }
                case 'simulation-refused': {
                    return {
                        message: bodyOf(
                            failure.isApprovalSent
                                ? SIMULATION_REFUSED_AFTER_APPROVAL_BODY
                                : SIMULATION_REFUSED_BODY,
                        ),
                        title: stepTitle,
                    }
                }
                case 'below-minimum': {
                    return {
                        message: bodyOf(
                            failure.step === 'swap'
                                ? BELOW_MINIMUM_AFTER_APPROVAL_BODY
                                : BELOW_MINIMUM_BODY,
                        ),
                        title: stepTitle,
                    }
                }
                case 'no-signable-steps':
                case 'unsupported-steps': {
                    return {
                        message: bodyOf(
                            isApprovalSent
                                ? BODY_BY_REFUSAL['provider-declined']
                                : UNSUPPORTED_ORDER_BODY,
                        ),
                        title: stepTitle,
                    }
                }
                case 'signing-failed': {
                    return {
                        message: t('swap.execution.signing_failed_body'),
                        title: stepTitle,
                    }
                }
                case 'partly-sent':
                case 'device-proof-failed': {
                    const copy = copyOf(failure.error)
                    return { message: copy.body, title: copy.title }
                }
                // An offline failure surfaces its own copy — never the algod
                // fallback, which would blame the node for a request that
                // never reached it. An unknown outcome keeps its own headline:
                // "failed" would be a lie when the transaction may have landed.
                case 'submission-failed':
                case 'reverted': {
                    const copy = copyOf(failure.error)
                    const isUnknownOutcome =
                        failure.error instanceof SubmissionError &&
                        failure.error.classification === 'unknown-outcome'
                    return {
                        message: copy.body,
                        title: isUnknownOutcome ? copy.title : stepTitle,
                    }
                }
                case 'quantum-blocked': {
                    return {
                        message: t(failure.translationKey),
                        title: stepTitle,
                    }
                }
            }
        },
        [t, getMessage, canChooseProvider, describeDestinationFailure],
    )

    const refreshQuote = useCallback(
        async (confirmed: SwapQuote): Promise<RefreshedQuote> => {
            const offers = await createQuotes(confirmed.request).catch(
                (error: unknown): SwapQuote[] => {
                    logger.warn('Swap re-quote failed', { error })
                    return []
                },
            )
            const picked = pickRefreshedQuote(
                confirmed,
                offers,
                highImpactThreshold,
            )
            return {
                quote: picked,
                hasHigherFee:
                    !picked &&
                    offers.some(
                        offer =>
                            offer.provider === confirmed.provider &&
                            chargesHigherFee(confirmed, offer),
                    ),
            }
        },
        [createQuotes, highImpactThreshold],
    )

    const runSwap = useCallback(
        async (
            quote: SwapQuote,
            prepareDestination?: () => Promise<boolean>,
        ): Promise<SwapExecutionOutcome> => {
            setError(null)
            setTxIds([])
            cancelRequestedRef.current = false
            const run = swapFunnel.confirmed(quote)

            // The router holds a quote's claim once an order was sent, so a
            // second order for it would only 409.
            if (isSwapQuoteOrdered(quote.quoteId)) {
                run.stopped('quote_expired')
                setStatus('idle')
                return { kind: 'stale-quote' }
            }
            setStatus('preparing')

            if (prepareDestination) {
                isPreparingDestinationRef.current = true
                let isPrepared: boolean
                try {
                    isPrepared = await prepareDestination()
                } catch (error) {
                    if (cancelRequestedRef.current) {
                        logger.warn(
                            'Swap destination preparation failed after cancel',
                            { quoteId: quote.quoteId, error },
                        )
                        run.stopped('cancelled')
                        setStatus('idle')
                        return { kind: 'cancelled' }
                    }
                    const { message, title } = describeDestinationFailure(error)
                    run.failed('prepare', 'prepare_failed')
                    playFailure()
                    setStatus('error')
                    setError({ phase: 'prepare', message })
                    return {
                        kind: 'error',
                        phase: 'prepare',
                        message,
                        title,
                    }
                } finally {
                    isPreparingDestinationRef.current = false
                }
                if (!isPrepared || cancelRequestedRef.current) {
                    run.stopped('cancelled')
                    setStatus('idle')
                    return { kind: 'cancelled' }
                }
            }

            // The form prices a quote once, and the destination step above can
            // be slow: a quote about to lapse is re-priced rather than bounced.
            let quoteToRun = quote
            if (
                !isQuoteFresh(
                    quote,
                    Date.now() + SWAP_QUOTE_EXECUTION_MARGIN_MS,
                )
            ) {
                const refreshed = await refreshQuote(quote)
                if (cancelRequestedRef.current) {
                    run.stopped('cancelled')
                    setStatus('idle')
                    return { kind: 'cancelled' }
                }
                if (!refreshed.quote) {
                    run.stopped('quote_expired')
                    setStatus('idle')
                    return {
                        kind: 'stale-quote',
                        ...(refreshed.hasHigherFee && { hasHigherFee: true }),
                    }
                }
                quoteToRun = refreshed.quote
            }

            const progress: { current: SwapExecutionProgress } = {
                current: 'preparing',
            }
            // An opt-in the order asks for can send a transaction, so it holds
            // the sheet open as readying the destination above does.
            const readyPayout: Optional<EnsureSwapReceivable> =
                ensureReceivable &&
                (async params => {
                    isPreparingDestinationRef.current = true
                    try {
                        return await ensureReceivable(params)
                    } finally {
                        isPreparingDestinationRef.current = false
                    }
                })
            const executeQuote = (target: SwapQuote, approvalTxId?: string) =>
                executeSwap({
                    quote: target,
                    approvalTxId,
                    ensureReceivable: readyPayout,
                    signingSource: {
                        name: t('swap.signing.source_name'),
                        description: t('swap.signing.source_description'),
                    },
                    onProgress: next => {
                        progress.current = next
                        setStatus(next)
                    },
                    isCancelled: () => cancelRequestedRef.current,
                })
            let isApprovalSent = false
            let hasHigherFee = false
            let result: ExecuteSwapResult
            try {
                result = await executeQuote(quoteToRun)
                // The approval outlived the quote. The gas is spent, so an offer
                // no worse than the confirmed one runs on it without asking.
                if (result.kind === 'stale-quote' && result.approvalTxId) {
                    isApprovalSent = true
                    // Nothing is in flight, and a throw from here on must not
                    // read as a submission with no answer.
                    progress.current = 'preparing'
                    setStatus('preparing')
                    const refreshed = await refreshQuote(quote)
                    if (cancelRequestedRef.current) {
                        run.stopped('cancelled')
                        setStatus('idle')
                        return { kind: 'cancelled' }
                    }
                    if (refreshed.quote) {
                        quoteToRun = refreshed.quote
                        result = await executeQuote(
                            refreshed.quote,
                            result.approvalTxId,
                        )
                    } else hasHigherFee = refreshed.hasHigherFee
                }
            } catch (error) {
                const phase = ERROR_PHASE_BY_PROGRESS[progress.current]
                const couldHaveSubmitted =
                    phase === 'submission' || phase === 'status-update'
                if (phase === 'prepare' && cancelRequestedRef.current) {
                    run.stopped('cancelled')
                    setStatus('idle')
                    return { kind: 'cancelled' }
                }
                logger.warn('Swap execution stopped with an error', {
                    quoteId: quoteToRun.quoteId,
                    phase,
                    error,
                })
                if (couldHaveSubmitted) run.pending('unconfirmed')
                else run.failed(phase, 'unknown')
                const copy = couldHaveSubmitted
                    ? {
                          body: t('errors.submission.unknown_outcome.body'),
                          title: t('errors.submission.unknown_outcome.title'),
                      }
                    : resolveErrorCopy(
                          error,
                          t,
                          t(
                              FAILED_TITLE_KEY_BY_STEP[
                                  phase === 'prepare' ? 'prepare' : 'swap'
                              ],
                          ),
                          getMessage,
                      )
                playFailure()
                setStatus('error')
                setError({ phase, message: copy.body })
                return {
                    kind: 'error',
                    phase,
                    message: copy.body,
                    title: copy.title,
                }
            }

            const isPayoutDeclined =
                result.kind === 'failed' &&
                result.failure.reason === 'prepare-failed' &&
                result.failure.error instanceof SwapDestinationNotReadyError &&
                result.failure.error.isDeclined
            if (
                (progress.current === 'preparing' &&
                    cancelRequestedRef.current) ||
                isPayoutDeclined
            ) {
                run.stopped('cancelled')
                setStatus('idle')
                return { kind: 'cancelled' }
            }
            reportResult(run, quoteToRun, result)
            setStatus(STATUS_BY_RESULT[result.kind])
            if (result.kind === 'success') {
                setTxIds(result.txIds)
                return {
                    kind: 'success',
                    isPaidOutLater: result.isPaidOutLater ?? false,
                    ...(result.isUnconfirmed ? { isUnconfirmed: true } : {}),
                }
            }
            if (result.kind === 'user-rejected') {
                setError({
                    phase: 'signing',
                    message: t('swap.execution.user_rejected'),
                })
                return { kind: 'cancelled' }
            }
            if (result.kind === 'failed') {
                const { phase } = result.failure
                if (result.failure.reason === 'submission-failed') {
                    handleSubmitError(result.failure.error)
                } else {
                    playFailure()
                }
                const { message, title } = describeFailure(
                    result.failure,
                    isApprovalSent,
                )
                setError({ phase, message })
                return {
                    kind: 'error',
                    phase,
                    message,
                    title,
                    ...(result.failure.reason === 'partly-sent' && {
                        isPartlySent: true,
                    }),
                }
            }
            if (
                result.kind === 'stale-quote' &&
                (isApprovalSent || result.isApprovalSent)
            ) {
                return {
                    kind: 'stale-quote',
                    isApprovalSent: true,
                    ...(hasHigherFee && { hasHigherFee: true }),
                }
            }
            return { kind: result.kind }
        },
        [
            executeSwap,
            refreshQuote,
            ensureReceivable,
            t,
            getMessage,
            describeFailure,
            describeDestinationFailure,
            handleSubmitError,
            playFailure,
            setStatus,
        ],
    )

    const { invalidate: invalidateSwapHistory } = useSwapHistoryInvalidator()
    const execute = useCallback<UseSwapExecutionResult['execute']>(
        async (quote, prepareDestination) => {
            const outcome = await runSwap(quote, prepareDestination)
            // The swap screen stays mounted for the life of its tab, so nothing
            // else refreshes its pair chips and "see all" list.
            if (outcome.kind === 'success') invalidateSwapHistory()
            return outcome
        },
        [runSwap, invalidateSwapHistory],
    )

    const reset = useCallback(() => {
        setStatus('idle')
        setError(null)
        setTxIds([])
        cancelRequestedRef.current = false
        resetMutation()
    }, [resetMutation, setStatus])

    const cancel = useCallback(() => {
        // A React render can lag behind the transition to signing.
        if (statusRef.current !== 'preparing') return false
        cancelRequestedRef.current = true
        return !isPreparingDestinationRef.current
    }, [])

    return {
        execute,
        cancel,
        status,
        error,
        txIds,
        reset,
    }
}
