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
    AppError,
    ErrorCategory,
    logger,
    withLockIfFree,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { IntegrityLastFailure } from './access-state'
import { INTEGRITY_ENROL_FAILURE_REPORTED_SESSION_KEY } from './storage-keys'

// Web Locks span every extension page, so the popup and an expanded tab that
// both see a failure report it once.
const REPORT_LOCK = 'pera-integrity-enrol-failure-report'

// The user ended these: they closed the check tab or dismissed the check.
const USER_ENDED_DETAILS: readonly string[] = ['tab-closed', 'dismissed']

/** Its message is the failure's reason: Sentry keeps an error's message and drops the logged context. */
export class IntegrityEnrolmentFailedError extends AppError {
    constructor(failure: IntegrityLastFailure) {
        super(
            [failure.code, failure.detail].filter(Boolean).join(' ') ||
                'no reason given',
            {
                category: ErrorCategory.NETWORK,
                retryable: true,
                reportCode: 'integrity.enrol-failed',
            },
        )
    }
}

/**
 * Reports an enrolment failure once, from the first extension page to see it:
 * the worker that records it has no crash reporter. Never throws.
 */
export const reportEnrolFailureOnce = async (
    failure: Nullable<IntegrityLastFailure>,
): Promise<void> => {
    if (failure?.phase !== 'enrol') return
    if (USER_ENDED_DETAILS.includes(failure.detail ?? '')) return
    try {
        // A page that finds the lock held leaves the report to its holder.
        await withLockIfFree(REPORT_LOCK, async () => {
            const stored = await chrome.storage.session.get(
                INTEGRITY_ENROL_FAILURE_REPORTED_SESSION_KEY,
            )
            const reportedAt =
                stored[INTEGRITY_ENROL_FAILURE_REPORTED_SESSION_KEY]
            if (typeof reportedAt === 'number' && reportedAt >= failure.at) {
                return
            }
            await chrome.storage.session.set({
                [INTEGRITY_ENROL_FAILURE_REPORTED_SESSION_KEY]: failure.at,
            })
            logger.error('Web integrity enrolment failed', {
                error: new IntegrityEnrolmentFailedError(failure),
            })
        })
    } catch (error) {
        logger.warn('Reporting a web integrity enrolment failure failed', {
            error,
        })
    }
}
