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

import { AppError, ErrorSeverity } from '@perawallet/wallet-core-shared'

// The device has no official Play Store or its service won't bind; the app can't fix that, so it logs as expected.
export class PlayStoreUnavailableError extends AppError {
    constructor(code: string, originalError: Error) {
        super(
            originalError.message,
            {
                severity: ErrorSeverity.LOW,
                expected: true,
                reportCode: `app_integrity.${code}`,
            },
            originalError,
        )
    }
}

// Play Integrity -100 is Google's own unknown internal error; it's retried and only reported as a defect once it keeps failing.
export class PlayIntegrityInternalError extends AppError {
    constructor(originalError: Error) {
        super(
            originalError.message,
            {
                severity: ErrorSeverity.LOW,
                expected: true,
                reportCode: 'app_integrity.ERR_APP_INTEGRITY_INTERNAL_ERROR',
            },
            originalError,
        )
    }
}

// The Play Store process died while the call was pending; Play gives that no integrity error code of its own.
export class PlayIntegrityServiceDiedError extends AppError {
    constructor(originalError: Error) {
        super(
            originalError.message,
            {
                severity: ErrorSeverity.LOW,
                expected: true,
                reportCode: 'app_integrity.play_service_died',
            },
            originalError,
        )
    }
}

// Guarded routes are down for this launch: attestation keeps failing and no earlier token is held.
export class IntegrityTokenMissingError extends AppError {
    constructor(originalError: Error) {
        super(
            originalError.message,
            {
                severity: ErrorSeverity.HIGH,
                reportCode: 'app_integrity.token_missing',
            },
            originalError,
        )
    }
}
