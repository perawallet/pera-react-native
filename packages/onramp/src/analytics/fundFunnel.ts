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
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    keepLateResult,
    takeLateResult,
    track,
    usdBucket,
    watchConsent,
    type EntryPoint,
    type EventProperties,
    type EventValue,
} from '@perawallet/wallet-core-device'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { SWAP_STATUS_REVERSIBLE_MS } from '@perawallet/wallet-core-swaps'
import type { OnrampStatus, RampQuote } from '../models'

const STEPS = ['open', 'quote', 'submit'] as const

type FundStep = (typeof STEPS)[number]

export type FundBlockReason = EventValue<'fund_blocked', 'reason'>

type FundVisit = {
    entryPoint: EntryPoint
    chainId: Maybe<ChainId>
    /** The furthest step since the last handoff; null right after one. */
    lastStep: Nullable<FundStep>
    /** What this visit already reported, so a new quote doesn't report it again. */
    reported: Set<string>
    isRunning: boolean
    hasEnded: boolean
}

// One at a time: a visit ends when Fund loses focus.
let current: Nullable<FundVisit> = null

// The id stays on the device: it only finds the record again.
const lateIdOf = (orderId: string): string => `fund:${orderId}`

const commonOf = (visit: FundVisit) => ({
    entry_point: visit.entryPoint,
    chain_id: visit.chainId,
})

const advance = (visit: FundVisit, step: FundStep, chainId: ChainId): void => {
    visit.chainId = chainId
    if (
        visit.lastStep === null ||
        STEPS.indexOf(step) > STEPS.indexOf(visit.lastStep)
    ) {
        visit.lastStep = step
    }
}

const isFirst = (visit: FundVisit, key: string): boolean => {
    if (visit.reported.has(key)) return false
    visit.reported.add(key)
    return true
}

const reportAbandon = (visit: FundVisit): void => {
    if (visit.lastStep === null) return
    track('fund_abandon', { ...commonOf(visit), last_step: visit.lastStep })
}

export type FundRun = {
    /** Nothing was ordered, and the user is back on the form. */
    blocked: (reason: FundBlockReason) => void
    /** The checkout opened, or the deposit details are on screen. */
    handedOff: (orderId: string) => void
    /** The order could not be created. */
    failed: () => void
}

const IGNORED_RUN: FundRun = {
    blocked: () => undefined,
    handedOff: () => undefined,
    failed: () => undefined,
}

const createRun = (
    visit: FundVisit,
    offer: EventProperties<'fund_submit'>,
): FundRun => {
    const hasConsentHeld = watchConsent()
    let isOver = false
    const once = (report: () => void): void => {
        if (isOver) return
        isOver = true
        visit.isRunning = false
        if (hasConsentHeld()) report()
    }

    return {
        blocked: reason =>
            once(() => {
                track('fund_blocked', { ...commonOf(visit), reason })
                if (visit.hasEnded) reportAbandon(visit)
            }),
        handedOff: orderId =>
            once(() => {
                visit.lastStep = null
                visit.reported.clear()
                track('fund_handoff', offer)
                keepLateResult(lateIdOf(orderId), offer)
            }),
        failed: () =>
            once(() => {
                visit.lastStep = null
                visit.reported.clear()
                track('fund_fail', {
                    ...offer,
                    is_delayed: false,
                    reason: 'order_failed',
                })
            }),
    }
}

const LATE_FAILURE_BY_STATUS: Partial<
    Record<OnrampStatus, EventValue<'fund_fail', 'reason'>>
> = {
    failed: 'failed',
    expired: 'expired',
    cancelled: 'cancelled',
    refunded: 'refunded',
}

// A provider may still overturn these for a while.
const REVERSIBLE_STATUSES: ReadonlySet<OnrampStatus> = new Set([
    'expired',
    'cancelled',
])

/** Reports the steps of one visit to Fund; ignored while no visit is open. */
export const fundFunnel = {
    open: (entryPoint: EntryPoint, chainId: Maybe<ChainId>): void => {
        fundFunnel.leave()
        current = {
            entryPoint,
            chainId,
            lastStep: 'open',
            reported: new Set(),
            isRunning: false,
            hasEnded: false,
        }
        track('fund_open', commonOf(current))
    },
    leave: (): void => {
        if (!current) return
        const visit = current
        current = null
        visit.hasEnded = true
        // An order still being placed reports its own end.
        if (!visit.isRunning) reportAbandon(visit)
    },
    /** `requestedAt` is left out for a quote kept from an earlier visit. */
    quoted: (chainId: ChainId, requestedAt?: number): void => {
        if (!current) return
        advance(current, 'quote', chainId)
        if (!isFirst(current, 'quote')) return
        track('fund_quote', {
            ...commonOf(current),
            duration_s:
                requestedAt === undefined
                    ? undefined
                    : (Date.now() - requestedAt) / 1000,
        })
    },
    quoteBlocked: (chainId: ChainId, reason: FundBlockReason): void => {
        if (!current) return
        current.chainId = chainId
        if (!isFirst(current, `blocked:${reason}`)) return
        track('fund_blocked', { ...commonOf(current), reason })
    },
    submitted: (chainId: ChainId, quote: RampQuote): FundRun => {
        if (!current) return IGNORED_RUN
        if (current.lastStep === 'open') fundFunnel.quoted(chainId)
        advance(current, 'submit', chainId)
        current.isRunning = true
        const offer = {
            ...commonOf(current),
            provider: quote.provider,
            value_bucket: usdBucket(quote.sourceValueInUsd),
        }
        track('fund_submit', offer)
        return createRun(current, offer)
    },
    /** An order's status from the history; one that is not an end is ignored. */
    orderStatusRead: (orderId: string, status: OnrampStatus): void => {
        const reason = LATE_FAILURE_BY_STATUS[status]
        if (status !== 'completed' && !reason) return
        const kept = takeLateResult(
            lateIdOf(orderId),
            REVERSIBLE_STATUSES.has(status) ? SWAP_STATUS_REVERSIBLE_MS : 0,
        )
        if (!kept) return
        const result = {
            ...(kept.properties as EventProperties<'fund_submit'>),
            is_delayed: true,
        }
        if (reason) track('fund_fail', { ...result, reason })
        else track('fund_complete', result)
    },
}
