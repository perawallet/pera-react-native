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
    track,
    usdBucket,
    type AssetKind,
    type EntryPoint,
    type EventProperties,
    type EventValue,
} from '@perawallet/wallet-core-device'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import type { SwapAsset, SwapQuote } from '../models'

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
    isRunning: boolean
    hasEnded: boolean
}

// One at a time: only the focused screen swaps, and a visit ends on its blur.
let current: Nullable<SwapVisit> = null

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

const commonOf = (visit: SwapVisit, chainId: Maybe<ChainId>) => ({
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

const isNative = ({ ref }: SwapAsset): boolean => {
    try {
        return nativeAssetFor(ref.chainId).assetId === ref.assetId
    } catch {
        // Throws for a chain with no assets adapter; reporting must not stop a swap.
        return false
    }
}

const assetKindOf = (asset: SwapAsset): AssetKind => {
    if (isNative(asset)) return 'native'
    const group = asset.crossChainAssetGroup?.id
    return group && STABLECOIN_GROUPS.has(group) ? 'stablecoin' : 'other'
}

const offerOf = (
    visit: SwapVisit,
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
    /** Signing is done and the submission starts. */
    signed: () => void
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
    signed: () => undefined,
    stopped: () => undefined,
    pending: () => undefined,
    completed: () => undefined,
    failed: () => undefined,
}

const createRun = (visit: SwapVisit, quote: SwapQuote): SwapRun => {
    const startedAt = Date.now()
    const { chainId } = quote.request.sourceAsset
    const offer = offerOf(visit, quote)
    let hasSigned = false

    // A second swap in the same visit reports its own steps.
    const submitted = (): void => {
        visit.isRunning = false
        visit.lastStep = null
        visit.stopReason = 'left'
        visit.reported.clear()
    }

    return {
        signed: () => {
            if (hasSigned) return
            hasSigned = true
            advance(visit, 'sign', chainId)
            track('swap_sign', offer)
        },
        stopped: reason => {
            visit.isRunning = false
            visit.stopReason = reason
            if (visit.hasEnded) reportAbandon(visit)
        },
        pending: reason => {
            submitted()
            track('swap_pending', { ...commonOf(visit, chainId), reason })
        },
        completed: () => {
            submitted()
            track('swap_complete', {
                ...offer,
                duration_s: secondsSince(startedAt),
                is_delayed: false,
            })
        },
        failed: (stage, reason) => {
            submitted()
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
            isRunning: false,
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
        if (!visit.isRunning) reportAbandon(visit)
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
        if (!current) return IGNORED_RUN
        current.isRunning = true
        current.stopReason = 'left'
        advance(current, 'confirm', quote.request.sourceAsset.chainId)
        track('swap_confirm', offerOf(current, quote))
        return createRun(current, quote)
    },
}
