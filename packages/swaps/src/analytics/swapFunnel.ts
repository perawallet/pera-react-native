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

import { nativeAssetFor } from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    hasLateResult,
    keepLateResult,
    takeLateResult,
    track,
    usdBucket,
    watchConsent,
    type AssetKind,
    type EntryPoint,
    type EventProperties,
    type EventValue,
} from '@perawallet/wallet-core-device'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import type { SwapAsset, SwapQuote, SwapStatus } from '../models'

const STEPS = ['open', 'amount', 'quote', 'review', 'confirm', 'sign'] as const

type SwapStep = (typeof STEPS)[number]

export type SwapStopReason = EventValue<'swap_abandon', 'reason'>

type SwapVisit = {
    entryPoint: EntryPoint
    chainId: Maybe<ChainId>
    /** The furthest step since the last submission; null right after one. */
    lastStep: Nullable<SwapStep>
    stopReason: SwapStopReason
    /** What this visit already reported, so an edit doesn't report it again. */
    reported: Set<string>
    /** The swap being signed or sent, until it ends. */
    running: Nullable<RunningSwap>
    hasEnded: boolean
}

type RunningSwap = {
    visit: SwapVisit
    lateId: Nullable<string>
    hasConsentHeld: () => boolean
    reportSigned: () => void
}

// One at a time: only the focused screen swaps, and a visit ends on its blur.
let current: Nullable<SwapVisit> = null

// Outlives the visit's screen: the swap goes on when the user leaves it.
let running: Nullable<RunningSwap> = null

// The id stays on the device: it only finds the record again.
const lateIdOf = (orderId: string): string => `swap:${orderId}`

const advance = (visit: SwapVisit, step: SwapStep, chainId: ChainId): void => {
    visit.chainId = chainId
    if (
        visit.lastStep === null ||
        STEPS.indexOf(step) > STEPS.indexOf(visit.lastStep)
    ) {
        visit.lastStep = step
    }
}

const isFirst = (visit: SwapVisit, key: string): boolean => {
    if (visit.reported.has(key)) return false
    visit.reported.add(key)
    return true
}

const commonOf = (
    visit: Pick<SwapVisit, 'entryPoint'>,
    chainId: Maybe<ChainId>,
) => ({
    entry_point: visit.entryPoint,
    chain_id: chainId,
})

const reportAbandon = (visit: SwapVisit): void => {
    if (visit.lastStep === null) return
    track('swap_abandon', {
        ...commonOf(visit, visit.chainId),
        last_step: visit.lastStep,
        reason: visit.stopReason,
    })
}

const STABLECOIN_GROUPS: ReadonlySet<string> = new Set(['usdc', 'usdt'])

type KindOfAsset = Pick<SwapAsset, 'ref' | 'crossChainAssetGroup'>

const isNative = ({ ref }: KindOfAsset): boolean => {
    try {
        return nativeAssetFor(ref.chainId).assetId === ref.assetId
    } catch {
        // Throws for a chain with no assets adapter; reporting must not stop a flow.
        return false
    }
}

export const assetKindOf = (asset: KindOfAsset): AssetKind => {
    if (isNative(asset)) return 'native'
    const group = asset.crossChainAssetGroup?.id
    return group && STABLECOIN_GROUPS.has(group) ? 'stablecoin' : 'other'
}

const offerOf = (
    visit: Pick<SwapVisit, 'entryPoint'>,
    quote: SwapQuote,
): EventProperties<'swap_review'> => ({
    ...commonOf(visit, quote.request.sourceAsset.chainId),
    value_bucket: usdBucket(quote.amountInUsdValue),
    asset_in_kind: assetKindOf(quote.assetIn),
    asset_out_kind: assetKindOf(quote.assetOut),
    provider: quote.provider,
})

const secondsSince = (startedAt: number): number =>
    (Date.now() - startedAt) / 1000

export type SwapRun = {
    /** Nothing was sent, and the user is back on the form. */
    stopped: (reason: SwapStopReason) => void
    /** Sent, or proposed; the final result comes later. */
    pending: (reason: EventValue<'swap_pending', 'reason'>) => void
    completed: () => void
    failed: (
        stage: EventValue<'swap_fail', 'stage'>,
        reason: EventValue<'swap_fail', 'reason'>,
    ) => void
}

const IGNORED_RUN: SwapRun = {
    stopped: () => undefined,
    pending: () => undefined,
    completed: () => undefined,
    failed: () => undefined,
}

const createRun = (visit: SwapVisit, quote: SwapQuote): SwapRun => {
    const startedAt = Date.now()
    const { chainId } = quote.request.sourceAsset
    const offer = offerOf(visit, quote)
    const hasConsentHeld = watchConsent()
    let hasSigned = false
    const swap: RunningSwap = {
        visit,
        lateId: null,
        hasConsentHeld,
        reportSigned: () => {
            if (hasSigned || !hasConsentHeld()) return
            hasSigned = true
            advance(visit, 'sign', chainId)
            track('swap_sign', offer)
        },
    }
    running = swap
    visit.running = swap

    // False when a newer swap of the visit has taken over.
    const release = (): boolean => {
        if (running === swap) running = null
        if (visit.running !== swap) return false
        visit.running = null
        return true
    }

    // A second swap in the same visit reports its own steps.
    const submitted = (): void => {
        if (!release()) return
        visit.lastStep = null
        visit.stopReason = 'left'
        visit.reported.clear()
    }

    // The tracker follows an order from its broadcast, so it can learn the
    // result, and report it, before the run ends.
    const isReported = (): boolean =>
        !hasConsentHeld() ||
        (swap.lateId !== null && !hasLateResult(swap.lateId))

    const forget = (): void => {
        if (swap.lateId) takeLateResult(swap.lateId)
    }

    return {
        stopped: reason => {
            const isLatest = release()
            if (isReported()) return
            forget()
            if (!isLatest) return
            visit.stopReason = reason
            if (visit.hasEnded) reportAbandon(visit)
        },
        pending: reason => {
            submitted()
            if (isReported()) return
            track('swap_pending', { ...commonOf(visit, chainId), reason })
        },
        completed: () => {
            submitted()
            if (isReported()) return
            forget()
            track('swap_complete', {
                ...offer,
                duration_s: secondsSince(startedAt),
                is_delayed: false,
            })
        },
        failed: (stage, reason) => {
            submitted()
            if (isReported()) return
            forget()
            track('swap_fail', {
                ...offer,
                duration_s: secondsSince(startedAt),
                is_delayed: false,
                stage,
                reason,
            })
        },
    }
}

// Expired and cancelled are left out: a provider may still overturn them, and
// the order is no longer followed once it can't.
const LATE_FAILURE_BY_STATUS: Partial<
    Record<SwapStatus, EventValue<'swap_fail', 'reason'>>
> = {
    failed: 'unknown',
    refunded: 'refunded',
}

type LateSwap = {
    offer: EventProperties<'swap_review'>
    duration_s: number
    is_delayed: true
}

const takeLateSwap = (orderId: string): Nullable<LateSwap> => {
    const result = takeLateResult(lateIdOf(orderId))
    if (!result) return null
    return {
        offer: result.properties as EventProperties<'swap_review'>,
        duration_s: secondsSince(result.startedAt),
        is_delayed: true,
    }
}

/**
 * Reports the steps of one visit to a swap screen. Every step is ignored while
 * no visit is open, so a hook shared with another screen may call it freely.
 */
export const swapFunnel = {
    open: (entryPoint: EntryPoint, chainId: Maybe<ChainId>): void => {
        swapFunnel.leave()
        current = {
            entryPoint,
            chainId,
            lastStep: 'open',
            stopReason: 'left',
            reported: new Set(),
            running: null,
            hasEnded: false,
        }
        track('swap_open', commonOf(current, chainId))
    },
    leave: (): void => {
        if (!current) return
        const visit = current
        current = null
        visit.hasEnded = true
        // A swap still running reports its own end.
        if (!visit.running) reportAbandon(visit)
    },
    amountEntered: (
        chainId: ChainId,
        method: EventValue<'swap_amount_enter', 'method'>,
    ): void => {
        if (!current) return
        advance(current, 'amount', chainId)
        if (!isFirst(current, 'amount')) return
        track('swap_amount_enter', { ...commonOf(current, chainId), method })
    },
    quoted: (quote: SwapQuote, requestedAt: number): void => {
        if (!current) return
        const { sourceAsset, destinationAsset } = quote.request
        advance(current, 'quote', sourceAsset.chainId)
        const pair = [sourceAsset, destinationAsset]
            .map(({ chainId, assetId }) => `${chainId}:${assetId}`)
            .join('>')
        if (!isFirst(current, `quote:${pair}`)) return
        track('swap_quote', {
            ...commonOf(current, sourceAsset.chainId),
            to_chain_id: destinationAsset.chainId,
            route_kind: quote.routeKind,
            duration_s: secondsSince(requestedAt),
        })
    },
    blocked: (
        chainId: ChainId,
        reason: EventValue<'swap_blocked', 'reason'>,
    ): void => {
        if (!current) return
        current.chainId = chainId
        if (!isFirst(current, `blocked:${reason}`)) return
        track('swap_blocked', { ...commonOf(current, chainId), reason })
    },
    reviewed: (quote: SwapQuote): void => {
        if (!current) return
        current.stopReason = 'left'
        advance(current, 'review', quote.request.sourceAsset.chainId)
        track('swap_review', offerOf(current, quote))
    },
    /** The confirmation was closed before it was confirmed. */
    reviewClosed: (): void => {
        if (current) current.stopReason = 'cancelled'
    },
    confirmed: (quote: SwapQuote): SwapRun => {
        if (!current) {
            // Its order must not be credited to an earlier swap.
            running = null
            return IGNORED_RUN
        }
        current.stopReason = 'left'
        advance(current, 'confirm', quote.request.sourceAsset.chainId)
        track('swap_confirm', offerOf(current, quote))
        return createRun(current, quote)
    },
    /** The swap itself is signed, not an approval before it, and goes out now. */
    signed: (): void => running?.reportSigned(),
    /** The running swap's result will come later, maybe after a restart. */
    expectLater: (orderId: string, quote: SwapQuote): void => {
        if (!running?.hasConsentHeld()) return
        const lateId = lateIdOf(orderId)
        if (keepLateResult(lateId, offerOf(running.visit, quote))) {
            running.lateId = lateId
        }
    },
    lateCompleted: (orderId: string): void => {
        const late = takeLateSwap(orderId)
        if (!late) return
        const { offer, ...result } = late
        track('swap_complete', { ...offer, ...result })
    },
    lateFailed: (
        orderId: string,
        stage: EventValue<'swap_fail', 'stage'>,
        reason: EventValue<'swap_fail', 'reason'>,
    ): void => {
        const late = takeLateSwap(orderId)
        if (!late) return
        const { offer, ...result } = late
        track('swap_fail', { ...offer, ...result, stage, reason })
    },
    /** A tracked order's status; one that is not an end is ignored. */
    orderStatusRead: (orderId: string, status: SwapStatus): void => {
        if (status === 'completed') {
            swapFunnel.lateCompleted(orderId)
            return
        }
        const reason = LATE_FAILURE_BY_STATUS[status]
        if (reason) swapFunnel.lateFailed(orderId, 'settlement', reason)
    },
}
