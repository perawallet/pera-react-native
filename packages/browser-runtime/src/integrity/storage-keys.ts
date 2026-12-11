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

/** chrome.storage.session — the minted app-integrity JWT (memory-only). */
export const INTEGRITY_TOKEN_SESSION_KEY = 'integrity:token'
/** chrome.storage.session — consecutive mint failures and the next allowed attempt. */
export const INTEGRITY_BACKOFF_SESSION_KEY = 'integrity:backoff'
/** chrome.storage.session: the in-flight enrolment attempt, so worker eviction loses nothing. */
export const INTEGRITY_ENROL_ATTEMPT_SESSION_KEY = 'integrity:enrol-attempt'
/** chrome.storage.session: consecutive enrolment failures and the next allowed attempt. */
export const INTEGRITY_ENROL_BACKOFF_SESSION_KEY = 'integrity:enrol-backoff'
/** chrome.storage.session: set when attest asked for enrolment; open extension pages watch it. */
export const INTEGRITY_ENROL_NEEDED_SESSION_KEY = 'integrity:enrol-needed'
/** chrome.storage.session: the last mint or enrol failure, removed on that phase's next success. */
export const INTEGRITY_LAST_FAILURE_SESSION_KEY = 'integrity:last-failure'
/** chrome.storage.session: how many times attest answered APP_INTEGRITY_REVOKED this session. */
export const INTEGRITY_REVOCATIONS_SESSION_KEY = 'integrity:revocations'
/** chrome.storage.session: user-initiated enrolment retries this session. */
export const INTEGRITY_USER_RETRIES_SESSION_KEY = 'integrity:user-retries'
/** chrome.storage.session: `at` of the last enrolment failure an extension page reported. Pages write it, not the worker. */
export const INTEGRITY_ENROL_FAILURE_REPORTED_SESSION_KEY =
    'integrity:enrol-failure-reported'
