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

import { VerificationState } from '@perawallet/wallet-core-card'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { AccountPreparation } from './useFinishRegistrationOnVerified'

/**
 * The "Submit Your Documents" checklist row's visual state.
 * - `locked`: the details aren't in yet, and KYC only starts after them.
 * - `unverified`: KYC not submitted yet (or state unknown).
 * - `pending`: submitted and under review.
 * - `submitted-unconfirmed`: KYC was started for an account Baanx keeps
 *   UNVERIFIED during the review, so the documents may or may not be in.
 * - `preparing` / `preparing-slow`: verified, and Baanx is still creating
 *   the account (for longer than usual in the second case).
 * - `preparing-stalled`: the same, with no logins left this session.
 * - `sign-in-required`: verified, and only the user's sign-in can finish it.
 * - `record-missing`: only a sign-in can tell where this registration stands.
 *   The record stopped resolving before this device saw it verified, so the
 *   stored id may be wrong, or the registration completed and its session is
 *   gone.
 * - `account-locked`: Baanx locked the account after repeated failed logins.
 */
export type DocumentsState =
    | 'locked'
    | 'unverified'
    | 'pending'
    | 'submitted-unconfirmed'
    | 'verified'
    | 'preparing'
    | 'preparing-slow'
    | 'preparing-stalled'
    | 'sign-in-required'
    | 'record-missing'
    | 'account-locked'
    | 'rejected'
    | 'error'

export type DocumentsStateInput = {
    isLoading: boolean
    verificationState: Nullable<VerificationState>
    hasPollTimedOut: boolean
    isRegistrationComplete: boolean
    areDetailsSubmitted: boolean
    accountPreparation: AccountPreparation
    isLoginLocked: boolean
    isRecordMissing: boolean
    isAuthenticated: boolean
    /** KYC was started for this account from this device (see the card store). */
    hasStartedKyc: boolean
}

/**
 * Maps the polled KYC state to the documents row. Loading shows a neutral
 * pending row (no actionable CTA) so a cold entry can't flash "verify" at an
 * already-decided user. Only a review the poll gave up on escalates to the
 * retry 'error' row.
 *
 * Baanx creates the account before KYC, so neither a session nor a completed
 * registration proves the verdict: a signed-in user is `verified` only when
 * Baanx says so, and one whose state can't be read waits like a PENDING one.
 * A completed registration with no session has no user to read, so only a
 * sign-in can tell. An account under review still reads UNVERIFIED, so that
 * state shows as `submitted-unconfirmed` once KYC was started: it never claims
 * the documents are in, and always leaves a way back into KYC. Its reads are
 * never given up on for staying UNVERIFIED, so a give-up there means they
 * failed and gets the retry row.
 */
export const resolveDocumentsState = ({
    isLoading,
    verificationState,
    hasPollTimedOut,
    isRegistrationComplete,
    areDetailsSubmitted,
    accountPreparation,
    isLoginLocked,
    isRecordMissing,
    isAuthenticated,
    hasStartedKyc,
}: DocumentsStateInput): DocumentsState => {
    if (verificationState === VerificationState.Rejected) return 'rejected'
    if (isLoginLocked) return 'account-locked'
    if (isRecordMissing) return 'record-missing'
    if (isRegistrationComplete && !isAuthenticated) return 'record-missing'
    if (!areDetailsSubmitted) return 'locked'
    if (isLoading) return 'pending'
    switch (verificationState) {
        case VerificationState.Verified: {
            if (accountPreparation === 'preparing') return 'preparing'
            if (accountPreparation === 'slow') return 'preparing-slow'
            if (accountPreparation === 'stalled') return 'preparing-stalled'
            if (accountPreparation === 'sign-in') return 'sign-in-required'
            return 'verified'
        }
        case VerificationState.Pending: {
            return hasPollTimedOut ? 'error' : 'pending'
        }
        case VerificationState.Unverified: {
            if (!isAuthenticated) return 'unverified'
            if (hasPollTimedOut) return 'error'
            return hasStartedKyc ? 'submitted-unconfirmed' : 'unverified'
        }
        default: {
            if (isAuthenticated) return hasPollTimedOut ? 'error' : 'pending'
            return 'unverified'
        }
    }
}
