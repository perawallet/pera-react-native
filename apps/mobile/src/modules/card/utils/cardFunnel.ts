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

import {
    CARD_ISSUING_DELAYED_AFTER_MS,
    CardIssuanceState,
    FundingType,
    isCardOutcomeUnknown,
    isDuplicateError,
    isInvalidInputError,
    VerificationState,
    type CardApiError,
} from '@perawallet/wallet-core-card'
import {
    failureReasonOf,
    keepLateResult,
    takeLateResult,
    track,
    usdBucket,
    type EventValue,
    type FailureReason,
} from '@perawallet/wallet-core-device'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import type { Decimal } from 'decimal.js'

type CardStep = EventValue<'card_step', 'step'>
type DepositMethod = EventValue<'card_deposit_start', 'method'>

// Local ids of the results that arrive long after the screen that asked.
const KYC_SUBMITTED_ID = 'card_kyc_submitted'
const KYC_VERDICT_ID = 'card_kyc_verdict'
const ACTIVE_ID = 'card_active'

const statusOf = (error: unknown): Maybe<number> => {
    const status = (error as Maybe<{ response?: { status?: unknown } }>)
        ?.response?.status
    return typeof status === 'number' ? status : undefined
}

const reasonOf = (error: unknown, apiError?: CardApiError): FailureReason => {
    if (error instanceof UserRejectedSigningError) return 'cancelled'
    if (isCardOutcomeUnknown(error)) return 'unconfirmed'
    // Direct Baanx calls surface ky's own timeout.
    if (error instanceof Error && error.name === 'TimeoutError') {
        return 'network'
    }
    const failure = apiError ?? { status: statusOf(error) ?? undefined }
    // A 422 can also be a rejected code or form, so only a 409 counts alone.
    if (failure.status === 409 || isDuplicateError(failure)) {
        return 'duplicate'
    }
    if (isInvalidInputError(failure)) return 'invalid'
    return failure.status === undefined ? failureReasonOf(error) : 'server'
}

const reportVerified = (): void => {
    takeLateResult(KYC_SUBMITTED_ID)
    if (takeLateResult(KYC_VERDICT_ID)) {
        track('card_kyc_result', { result: 'verified' })
    }
}

// A failed identity check says something about the person, so it is never sent.
const forgetKyc = (): void => {
    takeLateResult(KYC_SUBMITTED_ID)
    takeLateResult(KYC_VERDICT_ID)
}

/** Reports a card application from the first form to an active card, and its deposits. */
export const cardFunnel = {
    step: (step: CardStep): void => track('card_step', { step }),
    failed: (
        step: CardStep,
        error: unknown,
        apiError?: CardApiError,
        reason: FailureReason = reasonOf(error, apiError),
    ): void => track('card_onboarding_fail', { step, reason }),
    /** The identity check was opened; its verdict can take days. */
    kycStarted: (): void => {
        cardFunnel.step('verification')
        keepLateResult(KYC_SUBMITTED_ID, {})
        keepLateResult(KYC_VERDICT_ID, {})
    },
    /** Safe to call on every read: each result is reported once per check. */
    kycStateRead: (state: Nullable<VerificationState>): void => {
        if (state === VerificationState.Verified) reportVerified()
        if (state === VerificationState.Rejected) forgetKyc()
        if (
            state === VerificationState.Pending &&
            takeLateResult(KYC_SUBMITTED_ID)
        ) {
            track('card_kyc_result', { result: 'pending' })
        }
    },
    created: (fundingType: FundingType): void => {
        track('card_created', {
            funding_type: fundingType === FundingType.Auto ? 'auto' : 'manual',
        })
        keepLateResult(ACTIVE_ID, {})
    },
    /** Safe to call on every read, like `kycStateRead`. */
    issuanceRead: (state: CardIssuanceState): void => {
        if (state === CardIssuanceState.VerificationRejected) {
            forgetKyc()
            return
        }
        if (
            state === CardIssuanceState.Loading ||
            state === CardIssuanceState.Unavailable ||
            state === CardIssuanceState.VerificationPending
        ) {
            return
        }
        // Baanx takes an order only once the identity check has passed.
        reportVerified()
        if (state !== CardIssuanceState.Ready) return
        const created = takeLateResult(ACTIVE_ID)
        if (!created) return
        track('card_active', {
            is_delayed:
                Date.now() - created.startedAt > CARD_ISSUING_DELAYED_AFTER_MS,
        })
    },
    /** `usdc` is in display units. */
    depositStarted: (method: DepositMethod, usdc: Nullable<Decimal>): void =>
        track('card_deposit_start', { method, value_bucket: usdBucket(usdc) }),
    // No size: with the time of the event it could point at one transfer.
    depositCompleted: (method: DepositMethod): void =>
        track('card_deposit_complete', { method }),
    depositFailed: (method: DepositMethod, error: unknown): void =>
        track('card_deposit_fail', { method, reason: reasonOf(error) }),
    /** For a card sign-out: the next session must not report this one's results. */
    forget: (): void => {
        forgetKyc()
        takeLateResult(ACTIVE_ID)
    },
}
