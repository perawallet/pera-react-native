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

import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import {
    AppError,
    ErrorCategory,
    ErrorSeverity,
} from '@perawallet/wallet-core-shared'

/** A regular-PIN change refused because the new PIN is the armed duress PIN. */
export class PinMatchesDuressPinError extends AppError {
    constructor() {
        super('The new PIN matches the armed duress PIN', {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.VALIDATION,
            messageKey: i18nKey('security.pin.matches_duress_pin'),
            recoverable: true,
            expected: true,
        })
    }
}

/** A duress PIN refused because it is the regular PIN, which would always unlock first. */
export class DuressPinMatchesPinError extends AppError {
    constructor() {
        super('The new duress PIN matches the regular PIN', {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.VALIDATION,
            messageKey: i18nKey('settings.security.duress_pin_matches_regular'),
            recoverable: true,
            expected: true,
        })
    }
}
