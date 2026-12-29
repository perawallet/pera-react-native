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

import { useCallback, useEffect, useRef, useState } from 'react'
import {
    partialMatchKey,
    useMutationState,
    useQueryClient,
    type FetchStatus,
    type Mutation,
    type MutationKey,
} from '@tanstack/react-query'
import {
    toScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable, Optional, Maybe } from '@perawallet/wallet-core-shared'
import { CardOrderNotVerifiedError } from '../api/card'
import { CardStatus, VerificationState, isKycVerified } from '../models'
import type { Card, CardEligibilityReason } from '../models'
import { cardMutationKeys } from './querykeys'
import { useCardStatusQuery } from './useCardStatusQuery'
import { useCardUserQuery } from './useCardUserQuery'
import { useOrderCardMutation } from './useOrderCardMutation'

/**
 * Poll cadence for a just-ordered card until it turns ACTIVE. Baanx documents
 * provisioning as "typically instant", worst case ~2 minutes.
 */
const STATUS_POLL_MS = 5000

/**
 * Poll cadence for the KYC decision while the dashboard waits with no card.
 * Deliberately slower than onboarding's 4s active-wait: this is an idle
 * background watch, not a "user just finished KYC" moment.
 */
const USER_POLL_MS = 15_000

/**
 * How long "being issued" may last with no card visible before the dashboard
 * offers to order again. Baanx documents provisioning as up to ~2 minutes,
 * and an order the app waits on gives up after 60 s.
 */
export const CARD_ISSUING_DELAYED_AFTER_MS = 3 * 60_000

export const CardIssuanceState = {
    /** Card/user state not known yet: the first fetch is running. */
    Loading: 'LOADING',
    /** Card/user state could not be read (failed or offline): offer a retry. */
    Unavailable: 'UNAVAILABLE',
    /** No card, and KYC is not decided yet (or not fetched): wait. */
    VerificationPending: 'VERIFICATION_PENDING',
    /** KYC REJECTED: terminal, a card can never be issued for this user. */
    VerificationRejected: 'VERIFICATION_REJECTED',
    /** Order in flight or accepted, or the card is provisioning (PENDING). */
    Issuing: 'ISSUING',
    /** ISSUING with no card visible for too long: offer a fresh order (docs/PERA_CARD.md). */
    IssuingDelayed: 'ISSUING_DELAYED',
    /** KYC is VERIFIED but no tax ID is on file, which an order needs. */
    TaxIdRequired: 'TAX_ID_REQUIRED',
    /** The order attempt failed for a non-KYC reason: offer a retry. */
    OrderFailed: 'ORDER_FAILED',
    /** The Baanx card exists: the dashboard can show real card affordances. */
    Ready: 'READY',
} as const
export type CardIssuanceState =
    (typeof CardIssuanceState)[keyof typeof CardIssuanceState]

export type UseCardIssuanceResult = {
    state: CardIssuanceState
    /** Fires a fresh order: after a failed or delayed attempt, or once a tax ID is added. */
    retryOrder: () => void
    /** Reads whatever left the state `Unavailable` again. */
    retryRead: () => void
    /** True while the state is `Unavailable` and a new read is running. */
    isRetryingRead: boolean
    /** The Baanx card, once the status query has one. `null` when there is no
     *  card yet, `undefined` while the first fetch is in flight. */
    card: Maybe<Card>
    /** True when the status query is paused waiting for connectivity. */
    isStatusPaused: boolean
    /**
     * Why Baanx won't issue a card yet, when it says so. Read alongside
     * `VerificationPending`, which otherwise can't distinguish "queued for
     * review" from "blocked on extra compliance checks".
     */
    eligibilityReason: Nullable<CardEligibilityReason>
}

type OrderAttempt = {
    status: 'idle' | 'pending' | 'success' | 'error'
    error: unknown
    /** `Date.now()` when the attempt started; 0 for a never-submitted entry. */
    submittedAt: number
}

type KeyedOrderAttempt = OrderAttempt & { mutationKey: MutationKey }

// `errorUpdateCount` rather than `isError`: a retry with no data resets the
// status to pending, and the user would lose the card actions meanwhile.
const hasFailedRead = (query: {
    data: unknown
    errorUpdateCount: number
    fetchStatus: FetchStatus
}): boolean =>
    query.data === undefined &&
    (query.errorUpdateCount > 0 || query.fetchStatus === 'paused')

/**
 * A "blocking" attempt disarms auto-ordering: an attempt that is running,
 * has succeeded (issuance is now the status query's job), or failed for a
 * real reason (surfaced as OrderFailed with an explicit retry). A refusal
 * because KYC isn't VERIFIED yet is NOT blocking: the user cache gets
 * invalidated and the flow legitimately returns to the pending wait.
 */
const isBlockingAttempt = (attempt: OrderAttempt): boolean => {
    if (attempt.status === 'pending' || attempt.status === 'success') {
        return true
    }
    return (
        attempt.status === 'error' &&
        !(attempt.error instanceof CardOrderNotVerifiedError)
    )
}

const isBlockingMutation = (mutation: Mutation): boolean =>
    isBlockingAttempt({
        status: mutation.state.status,
        error: mutation.state.error,
        submittedAt: mutation.state.submittedAt,
    })

/**
 * Owns getting the user from "onboarding finished" to "Baanx card exists".
 *
 * Baanx card issuance is client-initiated only (`POST /v1/card/order`) and
 * requires KYC VERIFIED, while onboarding deliberately completes with KYC
 * still PENDING. So the dashboard: watches the KYC state while there is no
 * card (15s poll, stops on a decision), auto-orders once per mount per
 * verified window when VERIFIED with no card on file (re-entering the
 * dashboard re-arms it), then polls the card status (5s) until the card
 * leaves its transient provisioning state.
 *
 * Safe to mount from several components at once: coordination runs through
 * the shared query cache and the `cardMutationKeys.order(scope)` mutation cache
 * entry (the same cross-caller pattern as freeze/unfreeze), so concurrent
 * instances observe one shared attempt instead of firing their own.
 *
 * Fail-neutral by design: a cold read error reports `Unavailable` (never a
 * missing card or a pending verification), and after a failed
 * order the explicit `retryOrder` is the recovery path; auto-fire stays
 * disarmed so a broken backend is never hammered.
 */
export const useCardIssuance = (scope: ChainScope): UseCardIssuanceResult => {
    const queryClient = useQueryClient()

    // Every order attempt on this network, whichever mounted instance fired
    // it. The network is matched here because `useMutationState` only re-reads
    // its filters on a cache event, not when the scope changes. Cache order
    // isn't part of TanStack's contract, so pick the newest by `submittedAt`.
    const allAttempts = useMutationState({
        filters: { mutationKey: cardMutationKeys.anyOrder },
        select: (mutation): KeyedOrderAttempt => ({
            mutationKey: mutation.options.mutationKey ?? [],
            status: mutation.state.status,
            error: mutation.state.error,
            submittedAt: mutation.state.submittedAt,
        }),
    })
    const orderAttempts = allAttempts.filter(attempt =>
        partialMatchKey(attempt.mutationKey, cardMutationKeys.order(scope)),
    )
    const latestAttempt = orderAttempts.reduce<Optional<OrderAttempt>>(
        (newest, attempt) =>
            newest === undefined || attempt.submittedAt >= newest.submittedAt
                ? attempt
                : newest,
        undefined,
    )
    const isOrderInFlight = latestAttempt?.status === 'pending'
    // Any accepted attempt, not only the newest: a Try Again that fails after
    // an accepted order must not hide that order or stop the poll for it.
    const hasOrderSucceeded = orderAttempts.some(
        attempt => attempt.status === 'success',
    )

    const statusQuery = useCardStatusQuery(scope, {
        // Poll while issuance is in motion: order accepted (or still in
        // flight) but the card not visible yet, or the card is visible but
        // still provisioning. This is the docs' "poll until ACTIVE".
        refetchInterval: query => {
            const card = query.state.data
            const shouldPoll =
                card == null
                    ? isOrderInFlight || hasOrderSucceeded
                    : card.status === CardStatus.Pending
            return shouldPoll ? STATUS_POLL_MS : false
        },
    })
    // Strict null: `undefined` means "not fetched yet" and must not count as
    // "has no card", or loading would briefly claim the card is missing.
    const hasNoCard = statusQuery.data === null

    const userQuery = useCardUserQuery(scope, {
        // The KYC watch only exists while there is no card: card-holders
        // never trigger dashboard /v1/user traffic.
        enabled: hasNoCard,
        refetchInterval: query => {
            const state = query.state.data?.verificationState
            const isDecided =
                state === VerificationState.Verified ||
                state === VerificationState.Rejected
            return isDecided ? false : USER_POLL_MS
        },
    })
    const verificationState = userQuery.data?.verificationState
    const isVerified = isKycVerified(verificationState ?? null)
    // Strict false: an unknown `hasTin` must not hold the order back.
    const needsTaxId = isVerified && userQuery.data?.hasTin === false

    const orderMutation = useOrderCardMutation(scope)
    const { mutate: mutateOrder } = orderMutation

    const hasBlockingAttempt =
        latestAttempt !== undefined && isBlockingAttempt(latestAttempt)
    const shouldAutoOrder =
        hasNoCard && isVerified && !needsTaxId && !hasBlockingAttempt

    // One auto-attempt per verified window. The ref latch resets only when
    // the user leaves VERIFIED, which breaks the pathological loop where
    // /v1/user says VERIFIED but the order endpoint keeps refusing (fire,
    // refusal, user invalidated, still VERIFIED, fire again, forever).
    const scopeKey = toScopeKey(scope)
    const firedScopeKeyRef = useRef<Nullable<ChainScopeKey>>(null)
    useEffect(() => {
        if (!isVerified) {
            firedScopeKeyRef.current = null
            return
        }
        if (!shouldAutoOrder || firedScopeKeyRef.current === scopeKey) return
        // Live re-check against the mutation cache: two instances mounting in
        // the same commit (dashboard shell + details tab) both pass the
        // render-time check, but only the first one finds the cache empty.
        // Also covers StrictMode's double-invoked effects.
        const hasSharedAttempt = queryClient
            .getMutationCache()
            .findAll({ mutationKey: cardMutationKeys.order(scope) })
            .some(isBlockingMutation)
        if (hasSharedAttempt) return
        firedScopeKeyRef.current = scopeKey
        mutateOrder()
    }, [isVerified, shouldAutoOrder, scope, scopeKey, queryClient, mutateOrder])

    const retryOrder = useCallback(() => {
        const mutationKey = cardMutationKeys.order(scope)
        if (queryClient.isMutating({ mutationKey })) return
        mutateOrder()
    }, [scope, queryClient, mutateOrder])

    const card = statusQuery.data
    let state: CardIssuanceState
    if (card) {
        state =
            card.status === CardStatus.Pending
                ? CardIssuanceState.Issuing
                : CardIssuanceState.Ready
    } else if (card === undefined) {
        state = hasFailedRead(statusQuery)
            ? CardIssuanceState.Unavailable
            : CardIssuanceState.Loading
    } else if (isOrderInFlight || hasOrderSucceeded) {
        // Succeeded-but-still-404 bridges the gap until the invalidated
        // status query sees the provisioning card.
        state = CardIssuanceState.Issuing
    } else if (needsTaxId) {
        // Ahead of OrderFailed: an order refused for the missing tax ID is
        // fixed by adding one, not by retrying.
        state = CardIssuanceState.TaxIdRequired
    } else if (hasBlockingAttempt) {
        // Only a settled non-KYC failure can reach here.
        state = CardIssuanceState.OrderFailed
    } else if (userQuery.data === undefined) {
        state = hasFailedRead(userQuery)
            ? CardIssuanceState.Unavailable
            : CardIssuanceState.Loading
    } else if (verificationState === VerificationState.Rejected) {
        state = CardIssuanceState.VerificationRejected
    } else if (isVerified && latestAttempt?.status !== 'error') {
        // The effect above fires the order for this state in the same commit.
        // A lingering not-verified refusal (the only error that can reach
        // here) shows the pending view instead: that window's attempt is
        // spent and the invalidated user cache is being refreshed.
        state = CardIssuanceState.Issuing
    } else {
        state = CardIssuanceState.VerificationPending
    }

    // Time-boxed from the latest order (see docs/PERA_CARD.md), so a remount
    // keeps the clock. The flip needs a status read from after the deadline:
    // polls pause in the background, and a card issued meanwhile must not be
    // offered a retry.
    const isWaitingForCard =
        state === CardIssuanceState.Issuing && card === null
    const latestSubmittedAt = latestAttempt?.submittedAt ?? 0
    const [waitingSince, setWaitingSince] = useState<Nullable<number>>(null)
    useEffect(() => {
        if (!isWaitingForCard) {
            setWaitingSince(null)
            return
        }
        setWaitingSince(latestSubmittedAt > 0 ? latestSubmittedAt : Date.now())
    }, [isWaitingForCard, latestSubmittedAt])
    const deadline =
        waitingSince === null
            ? null
            : waitingSince + CARD_ISSUING_DELAYED_AFTER_MS
    const [isPastDeadline, setIsPastDeadline] = useState(false)
    const { refetch: refetchStatus } = statusQuery
    useEffect(() => {
        setIsPastDeadline(false)
        if (deadline === null) return
        const timer = setTimeout(
            () => {
                setIsPastDeadline(true)
                void refetchStatus()
            },
            Math.max(0, deadline - Date.now()),
        )
        return () => clearTimeout(timer)
    }, [deadline, refetchStatus])

    const { refetch: refetchUser } = userQuery
    const retryRead = useCallback(() => {
        void (hasNoCard ? refetchUser() : refetchStatus())
    }, [hasNoCard, refetchUser, refetchStatus])

    const hasReadStatusSinceDeadline =
        deadline !== null && statusQuery.dataUpdatedAt >= deadline
    if (
        isWaitingForCard &&
        isPastDeadline &&
        hasReadStatusSinceDeadline &&
        !isOrderInFlight
    ) {
        state = CardIssuanceState.IssuingDelayed
    }

    return {
        state,
        retryOrder,
        retryRead,
        isRetryingRead:
            state === CardIssuanceState.Unavailable &&
            (statusQuery.isFetching || userQuery.isFetching),
        // Re-exposed so consumers don't mount a second observer of the same
        // status query just to read the card.
        card,
        isStatusPaused: statusQuery.fetchStatus === 'paused',
        eligibilityReason: userQuery.data?.eligibilityReason ?? null,
    }
}
