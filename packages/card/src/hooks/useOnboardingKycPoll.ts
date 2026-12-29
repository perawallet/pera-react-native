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
import { type ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { getCardApiError, isOnboardingNotFoundError } from '../api/errors'
import { OnboardingPhase, OnboardingStep, VerificationState } from '../models'
import { useCardStore } from '../store'
import { useCardSession } from './useCardSession'
import { useCardUserQuery } from './useCardUserQuery'
import { useOnboardingDetailsQuery } from './useOnboardingDetailsQuery'

/** Re-check cadence right after the user returns from the KYC session. */
const ACTIVE_POLL_INTERVAL_MS = 4000

/** A Sumsub review can take far longer than a minute, so the wait slows down. */
const BACKOFF_POLL_INTERVAL_MS = 15_000
const ACTIVE_POLL_WINDOW_MS = 60_000

/** How long a verified record is watched for the account; Try again covers a slower Baanx. */
const VERIFIED_WATCH_LIMIT_MS = 30 * 60_000

/** Consecutive poll failures (~12s) before giving up. */
const POLL_FAILURE_LIMIT = 3

/**
 * Consecutive "not reported back" polls (~60s) before giving up. An onboarding
 * record that stays UNVERIFIED (or any read on a state we don't model) means
 * the KYC provider never reported a result; polling it can't move it, so we
 * stop and let the consumer act.
 */
const STUCK_POLL_LIMIT = 15

const isDecided = (state: Nullable<VerificationState>): boolean =>
    state === VerificationState.Verified || state === VerificationState.Rejected

export type UseOnboardingKycPollOptions = {
    /** Gates polling (e.g. only once a KYC session has been opened). */
    enabled?: boolean
}

export type UseOnboardingKycPollResult = {
    /** Modelled KYC state; null while unfetched or on an unmodelled state. */
    verificationState: Nullable<VerificationState>
    /** Server reported a state we don't model (data present, unrecognised). */
    isStateUnknown: boolean
    /** No KYC state has been fetched yet — consumers avoid rendering an
     * actionable row until the first result lands. */
    isLoading: boolean
    /** Polling gave up: repeated failures, or the record never reported a
     * result (UNVERIFIED/unknown) for the whole budget. */
    hasPollTimedOut: boolean
    /**
     * The onboarding record says Baanx has created the account: its phase is
     * ACCOUNT, or a record this device saw verified no longer resolves. Free
     * to watch, unlike a login.
     */
    hasAccountSignal: boolean
    /**
     * The record no longer resolves and this device never saw it verified, so
     * the stored id may be wrong or dropped; only a sign-in can tell.
     */
    isRecordMissing: boolean
    /** Clears the give-up state and counters, then re-arms with a fresh fetch. */
    restartPolling: () => void
    refetch: () => void
}

/**
 * Polls the onboarding KYC state and knows when to give up. Shared by the
 * setup-status checklist and the verification entry screen so both stop
 * hammering a dead record and can surface an explicit error instead.
 * Before the account exists it reads the pre-auth onboarding record; once a
 * card session exists it reads the authenticated user, since the onboarding
 * record is no longer the source of truth for a registered user.
 */
export const useOnboardingKycPoll = (
    scope: ChainScope,
    { enabled = true }: UseOnboardingKycPollOptions = {},
): UseOnboardingKycPollResult => {
    const onboardingId = useCardStore(state => state.onboardingId)
    const verifiedOnboardingId = useCardStore(
        state => state.verifiedOnboardingId,
    )
    const setVerifiedOnboardingId = useCardStore(
        state => state.setVerifiedOnboardingId,
    )
    const isRegistrationComplete = useCardStore(
        state => state.onboardingStep === OnboardingStep.Completed,
    )
    const { isAuthenticated } = useCardSession(scope)
    const [hasPollTimedOut, setHasPollTimedOut] = useState(false)
    const pollStartedAtRef = useRef(Date.now())
    const verifiedSinceRef = useRef<Nullable<number>>(null)

    // Function form so polling stops on the very fetch that lands a decision,
    // with no mirror state and no one-render lag.
    const nextPollInterval = (
        state: Nullable<VerificationState>,
        isAccountCreated: boolean,
    ): number | false => {
        if (hasPollTimedOut || state === VerificationState.Rejected) {
            return false
        }
        // A verified record keeps being watched until Baanx turns it into an
        // account, which is what lets the post-KYC login run.
        if (isDecided(state) && isAccountCreated) return false
        if (state === VerificationState.Verified) {
            verifiedSinceRef.current ??= Date.now()
            if (
                Date.now() - verifiedSinceRef.current >=
                VERIFIED_WATCH_LIMIT_MS
            ) {
                return false
            }
        }
        return Date.now() - pollStartedAtRef.current < ACTIVE_POLL_WINDOW_MS
            ? ACTIVE_POLL_INTERVAL_MS
            : BACKOFF_POLL_INTERVAL_MS
    }

    // Keyed to the id it was read for: a sign-in can bridge a new onboarding
    // id onto the mounted checklist, and that record must still be polled.
    const [goneOnboardingId, setGoneOnboardingId] =
        useState<Nullable<string>>(null)
    const isRecordGone =
        onboardingId !== null && goneOnboardingId === onboardingId
    const [classifiedRecordError, setClassifiedRecordError] =
        useState<unknown>(null)
    const onboardingQuery = useOnboardingDetailsQuery(scope, {
        onboardingId,
        enabled: enabled && !isAuthenticated && !isRegistrationComplete,
        refetchInterval: query =>
            isRecordGone
                ? false
                : nextPollInterval(
                      query.state.data?.verificationState ?? null,
                      query.state.data?.phase === OnboardingPhase.Account,
                  ),
    })
    const userQuery = useCardUserQuery(scope, {
        enabled: enabled && isAuthenticated,
        refetchInterval: query =>
            nextPollInterval(query.state.data?.verificationState ?? null, true),
    })
    const recordError = onboardingQuery.error
    useEffect(() => {
        if (!recordError) return
        const errorOnboardingId = onboardingId
        let isCurrent = true
        void getCardApiError(recordError).then(apiError => {
            if (!isCurrent) return
            if (isOnboardingNotFoundError(apiError)) {
                setGoneOnboardingId(errorOnboardingId)
            }
            setClassifiedRecordError(recordError)
        })
        return () => {
            isCurrent = false
        }
    }, [recordError, onboardingId])
    const recordVerificationState =
        onboardingQuery.data?.verificationState ?? null
    useEffect(() => {
        if (isAuthenticated || onboardingId === null) return
        if (
            recordVerificationState === VerificationState.Verified &&
            verifiedOnboardingId !== onboardingId
        ) {
            setVerifiedOnboardingId(onboardingId)
        }
    }, [
        isAuthenticated,
        onboardingId,
        recordVerificationState,
        verifiedOnboardingId,
        setVerifiedOnboardingId,
    ])
    // Without a session, a gone record reads as a verified account only if
    // this device saw it verified first; otherwise only a sign-in can tell.
    const hasSeenVerified =
        onboardingId !== null && verifiedOnboardingId === onboardingId
    const isAccountRecordGone =
        !isAuthenticated && isRecordGone && hasSeenVerified
    const isRecordMissing = !isAuthenticated && isRecordGone && !hasSeenVerified
    const hasAccountSignal =
        !isAuthenticated &&
        (onboardingQuery.data?.phase === OnboardingPhase.Account ||
            isAccountRecordGone)
    const { data, isLoading, refetch, dataUpdatedAt, errorUpdatedAt } =
        isAuthenticated ? userQuery : onboardingQuery

    // A cold start after the account exists finds no record to read the
    // verdict from.
    const verificationState = isAccountRecordGone
        ? VerificationState.Verified
        : (data?.verificationState ?? null)
    // Until a record error is read, it may still turn out to mean verified.
    const isReadingRecordError =
        !isAuthenticated &&
        data === undefined &&
        recordError !== null &&
        recordError !== classifiedRecordError
    const isStateUnknown =
        data !== undefined && data !== null && verificationState === null
    // React Query's own loading flag — true only while the first fetch is
    // actually in flight; false when the query is disabled (no onboardingId) or
    // has errored with no data. Using `data === undefined` here would pin a
    // disabled/failed query to a neutral "loading" row with no recovery action.
    // "Reported back" = a modelled decision/review state (PENDING/VERIFIED/
    // REJECTED). UNVERIFIED and unknown (null-with-data) are "not reported".
    const hasReportedBack =
        verificationState !== null &&
        verificationState !== VerificationState.Unverified

    useEffect(() => {
        if (enabled) pollStartedAtRef.current = Date.now()
    }, [enabled])

    // Baanx keeps an account UNVERIFIED for the whole review, so only a
    // decision ends that watch: giving up would leave the verdict unseen.
    const isAwaitingAccountVerdict =
        isAuthenticated && verificationState === VerificationState.Unverified

    const pollFailuresRef = useRef(0)
    const unresolvedPollsRef = useRef(0)
    useEffect(() => {
        if (!errorUpdatedAt) return
        pollFailuresRef.current += 1
        if (pollFailuresRef.current >= POLL_FAILURE_LIMIT) {
            setHasPollTimedOut(true)
        }
    }, [errorUpdatedAt])
    useEffect(() => {
        if (!dataUpdatedAt) return
        pollFailuresRef.current = 0
        if (hasReportedBack || isAwaitingAccountVerdict) {
            // A real result landed, or an account's read worked again: clear
            // the counter and any stale give-up (e.g. one earned earlier while
            // UNVERIFIED, now that a late PENDING has arrived via the shared
            // cache) so the row/poll recover.
            unresolvedPollsRef.current = 0
            setHasPollTimedOut(false)
        } else {
            unresolvedPollsRef.current += 1
            if (unresolvedPollsRef.current >= STUCK_POLL_LIMIT) {
                setHasPollTimedOut(true)
            }
        }
    }, [dataUpdatedAt, hasReportedBack, isAwaitingAccountVerdict])

    const resetPollBudget = useCallback(() => {
        pollFailuresRef.current = 0
        unresolvedPollsRef.current = 0
        pollStartedAtRef.current = Date.now()
        verifiedSinceRef.current = null
        setHasPollTimedOut(false)
        setGoneOnboardingId(null)
    }, [])

    const restartPolling = useCallback(() => {
        resetPollBudget()
        void refetch()
    }, [resetPollBudget, refetch])

    // A newly bridged onboarding id gets its own polling budget.
    useEffect(() => {
        resetPollBudget()
    }, [onboardingId, resetPollBudget])

    const stableRefetch = useCallback(() => {
        void refetch()
    }, [refetch])

    return {
        verificationState,
        isStateUnknown,
        isLoading: isLoading || isReadingRecordError,
        hasPollTimedOut,
        hasAccountSignal,
        isRecordMissing,
        restartPolling,
        refetch: stableRefetch,
    }
}
