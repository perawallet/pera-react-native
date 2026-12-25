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
    ErrorSeverity,
} from '@perawallet/wallet-core-shared'

/**
 * The master key exists but is not held: the app is locked. Distinct from
 * `MasterKeyNotFoundError`, which migrations read as "fresh install" and
 * record themselves done; a locked read must make them retry instead.
 */
export class KeystoreLockedError extends AppError {
    constructor() {
        super('keystore is locked', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.LOW,
            retryable: true,
            expected: true,
        })
        // Not the constructor's name, which minification renames.
        this.name = 'KeystoreLockedError'
    }
}
