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
    failureReasonOf,
    type FailureReason,
} from '@perawallet/wallet-core-device'
import { ProposalOutcomeUnknownError } from '@perawallet/wallet-core-multisig'
import {
    SubmissionError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'

/** Why a transaction the user confirmed did not go through. */
export const submitFailureReasonOf = (error: unknown): FailureReason => {
    if (error instanceof UserRejectedSigningError) return 'cancelled'
    if (error instanceof ProposalOutcomeUnknownError) return 'unconfirmed'
    if (!(error instanceof SubmissionError)) return failureReasonOf(error)
    if (error.classification === 'unknown-outcome') return 'unconfirmed'
    const reason = failureReasonOf(error)
    return reason === 'unknown' ? 'rejected' : reason
}
