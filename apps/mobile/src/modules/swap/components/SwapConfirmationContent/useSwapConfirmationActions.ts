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

import { useCallback, useEffect, useRef } from 'react'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import { useLanguage } from '@hooks/useLanguage'
import { useRunAfterDelay } from '@hooks/useRunAfterDelay'
import { useToast } from '@hooks/useToast'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import { useEnableSwapDestinationChain } from '../../hooks/useEnableSwapDestinationChain'
import {
    useSwapExecution,
    type SwapExecutionStatus,
} from '../../hooks/useSwapExecution'
import {
    trackEvent,
    SwapEvent,
    AnalyticsMetadataKey,
    type RequiredEventPayloads,
} from '@analytics'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    scopeOfSwapAsset,
    swapFeeOf,
    useEnsureSwapDestination,
    useSwapHistoryInvalidator,
    type SwapQuote,
} from '@perawallet/wallet-core-swaps'
import { logger, type Maybe } from '@perawallet/wallet-core-shared'
import type { SwapConfirmationResult } from './SwapConfirmationContent'

const buildSwapStatusPayload = (
    quote: SwapQuote,
    scope: ChainScope,
): RequiredEventPayloads[SwapEvent.Failed] => {
    const usd = (value: Maybe<string>) =>
        value != null ? Number(value) : undefined
    return {
        [AnalyticsMetadataKey.ChainId]: scope.chainId,
        [AnalyticsMetadataKey.InputAsaId]: quote.assetIn.assetId,
        [AnalyticsMetadataKey.InputAsaName]: quote.assetIn.unitName ?? '',
        [AnalyticsMetadataKey.InputAmountAsAsa]:
            quote.amountIn?.toNumber() ?? 0,
        [AnalyticsMetadataKey.InputAmountAsUsd]: usd(quote.amountInUsdValue),
        [AnalyticsMetadataKey.OutputAsaId]: quote.assetOut.assetId,
        [AnalyticsMetadataKey.OutputAsaName]: quote.assetOut.unitName ?? '',
        [AnalyticsMetadataKey.OutputAmountAsAsa]:
            quote.amountOut?.toNumber() ?? 0,
        [AnalyticsMetadataKey.OutputAmountAsUsd]: usd(quote.amountOutUsdValue),
        [AnalyticsMetadataKey.SwapDate]: new Date().toISOString(),
        [AnalyticsMetadataKey.SwapDateTimestamp]: Date.now(),
        [AnalyticsMetadataKey.SwapAddress]: quote.request.sourceAddress,
    }
}

const SUCCESS_DISPLAY_MS = 3000

type UseSwapConfirmationActionsParams = {
    scope: ChainScope
    quote: SwapQuote
    canChooseProvider: boolean
}

type UseSwapConfirmationActionsResult = {
    swapStatus: SwapExecutionStatus
    handleSlideConfirm: () => Promise<void>
    handleClose: () => void
}

export const useSwapConfirmationActions = ({
    scope,
    quote,
    canChooseProvider,
}: UseSwapConfirmationActionsParams): UseSwapConfirmationActionsResult => {
    const { resolve, dismiss } = useBottomSheetResult<SwapConfirmationResult>()
    const { invalidate: invalidateSwapHistory } = useSwapHistoryInvalidator()
    const destinationScope = scopeOfSwapAsset(quote.request.destinationAsset)
    const { ensureReceivable } = useEnsureSwapDestination(destinationScope)
    // Also readies the payout account for an opt-in the order itself asks
    // for, on any route.
    const swapExecution = useSwapExecution({
        canChooseProvider,
        ensureReceivable,
    })
    const successCloseTimer = useRunAfterDelay()
    const inFlightRef = useRef(false)
    const hasFinishedRef = useRef(false)
    const { t } = useLanguage()
    const { infoToast } = useToast()
    const { playSuccess } = useTransactionOutcomeHaptics()
    const { enableDestinationChain } = useEnableSwapDestinationChain()

    const { execute, cancel, reset, status: swapStatus } = swapExecution
    const handleSlideConfirm = useCallback(async () => {
        if (inFlightRef.current || hasFinishedRef.current) return
        trackEvent(SwapEvent.Confirm, {
            [AnalyticsMetadataKey.ChainId]: scope.chainId,
        })
        inFlightRef.current = true
        try {
            // A same-chain payout is readied by the source chain's own order
            // steps; only another chain needs it done here.
            const outcome =
                quote.routeKind === 'cross-chain'
                    ? await execute(quote, async () => {
                          await enableDestinationChain(quote)
                          return ensureReceivable({
                              address: quote.request.destinationAddress,
                              scope: destinationScope,
                              assetId: quote.assetOut.assetId,
                          })
                      })
                    : await execute(quote)
            if (hasFinishedRef.current) {
                if (outcome.kind !== 'cancelled') {
                    logger.warn('Swap outcome after the sheet closed', {
                        kind: outcome.kind,
                    })
                }
                return
            }
            // Resolution starts an animation; confirm events can still arrive
            // before the sheet unmounts.
            hasFinishedRef.current = true
            if (outcome.kind === 'success') {
                // With the sheet's confirmed state, which the same status flip renders.
                playSuccess()
                // The pair chips and the "see all" list are both derived from
                // the account's swap record, which this swap just changed.
                // Nothing else refreshes them and the swap screen stays mounted
                // for the life of the tab, so without this they keep showing
                // whatever was cached — across restarts, since the result is
                // persisted.
                invalidateSwapHistory()
                trackEvent(SwapEvent.Completed, {
                    ...buildSwapStatusPayload(quote, scope),
                    [AnalyticsMetadataKey.PeraFeeAsAlgo]: swapFeeOf(
                        quote,
                        'pera',
                    )?.amount.toNumber(),
                    [AnalyticsMetadataKey.NetworkFeeAsAlgo]: swapFeeOf(
                        quote,
                        'network',
                    )?.amount.toNumber(),
                })
                successCloseTimer.schedule(() => {
                    resolve({
                        kind: 'confirm',
                        isPaidOutLater: outcome.isPaidOutLater,
                    })
                }, SUCCESS_DISPLAY_MS)
                return
            }
            if (outcome.kind === 'cancelled') {
                resolve({ kind: 'cancelled' })
                return
            }
            if (outcome.kind === 'pending-cosign') {
                // Proposed to the backend; co-signer approval pending. Close
                // immediately — the cosign resolver finishes submission later.
                resolve({ kind: 'pending-cosign' })
                return
            }
            if (outcome.kind === 'stale-quote') {
                // The quote outlived its TTL (e.g. an offline gap between
                // quote and confirm). Nothing executed — hand back to the
                // form for a re-quote and a fresh confirm.
                resolve({ kind: 'stale-quote' })
                return
            }
            if (outcome.kind === 'verifying-previous') {
                // An earlier attempt for this swap is still being verified —
                // nothing was re-signed or broadcast. Keep the form open so
                // the user can retry once that attempt resolves.
                infoToast(
                    t('swap.execution.verifying_previous_title'),
                    t('swap.execution.verifying_previous_body'),
                )
                resolve({ kind: 'cancelled' })
                return
            }
            trackEvent(SwapEvent.Failed, buildSwapStatusPayload(quote, scope))
            resolve({
                kind: 'error',
                message: outcome.message,
                title: outcome.title,
            })
        } finally {
            inFlightRef.current = false
        }
    }, [
        scope,
        quote,
        execute,
        ensureReceivable,
        enableDestinationChain,
        destinationScope,
        successCloseTimer,
        resolve,
        t,
        infoToast,
        invalidateSwapHistory,
        playSuccess,
    ])

    const handleClose = useCallback(() => {
        if (hasFinishedRef.current) {
            successCloseTimer.flush()
            return
        }
        if (inFlightRef.current) {
            if (cancel()) {
                hasFinishedRef.current = true
                resolve({ kind: 'cancelled' })
            }
        } else {
            hasFinishedRef.current = true
            successCloseTimer.flush()
            dismiss()
        }
    }, [cancel, successCloseTimer, resolve, dismiss])

    // Reset execution state once on mount so a re-opened sheet starts clean.
    useEffect(() => {
        reset()
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [])

    return {
        swapStatus,
        handleSlideConfirm,
        handleClose,
    }
}
