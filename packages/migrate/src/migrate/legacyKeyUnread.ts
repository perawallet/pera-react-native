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
    type ReadResult,
} from '@perawallet/wallet-core-shared'

/**
 * A key Pera 6 held could not be carried over because its read failed or came
 * back empty (an absent HD seed lands here too). The import leaves the account
 * pending and retries next launch. An absent standard-account key never gets
 * here: it is carried over keyless.
 */
export class LegacyKeyUnreadError extends AppError {
    readonly reason: ReadFailureReason

    constructor(reason: ReadFailureReason) {
        super(`Pera 6 key could not be read: ${reason}`, {
            category: ErrorCategory.STORAGE,
        })
        // Set explicitly so minification cannot rename the report's group.
        this.name = 'LegacyKeyUnreadError'
        this.reason = reason
    }
}

/** The reason for a key read that did not yield bytes; `read` is only reached for an empty value. */
export const unreadLegacyKeyReason = (
    read: ReadResult<Uint8Array>,
): ReadFailureReason => {
    switch (read.status) {
        case 'failed': {
            return read.reason
        }
        case 'absent': {
            return 'unknown'
        }
        case 'read': {
            return 'corrupt'
        }
    }
}
