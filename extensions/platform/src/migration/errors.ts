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
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import type { LegacyStoreCandidate } from './models'

/**
 * The Pera 6 store could not be read, so it may hold accounts. The import
 * defers and retries next launch rather than importing what is left.
 */
export class LegacyStoreReadError extends AppError {
    readonly reason: ReadFailureReason

    /** Empty when `reads` was malformed, and always on Android, which has no store candidates; otherwise says which stores hold accounts. */
    readonly storeCandidates: LegacyStoreCandidate[]

    constructor(
        reason: ReadFailureReason,
        storeCandidates: LegacyStoreCandidate[] = [],
    ) {
        super(`Pera 6 store could not be read: ${reason}`, {
            category: ErrorCategory.STORAGE,
        })
        // Set explicitly so minification cannot rename the report's group.
        this.name = 'LegacyStoreReadError'
        this.reason = reason
        this.storeCandidates = storeCandidates
    }
}

/**
 * The native wipe found a Pera 6 secret outside the scope JS proved and deleted nothing. Retrying
 * cannot change that: the secret stays until the proof set does.
 */
export class LegacyWipeOutOfScopeError extends AppError {
    constructor() {
        super('A Pera 6 secret outside the proven scope exists', {
            category: ErrorCategory.STORAGE,
        })
        this.name = 'LegacyWipeOutOfScopeError'
    }
}
