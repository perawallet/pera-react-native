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

/**
 * Thrown when fee delegation requires a valid app-integrity (device
 * attestation) token and none is available, so the request cannot proceed.
 * Callers own the user-facing wording for their flow.
 */
export class FeeDelegationAttestationRequiredError extends AppError {
    constructor(
        message = 'Device verification is required for fee-delegated transactions.',
    ) {
        super(message, { category: ErrorCategory.UNKNOWN, recoverable: false })
        this.name = 'FeeDelegationAttestationRequiredError'
    }
}

/**
 * Thrown when the fee-delegation backend returns a to-sign slot that is not
 * byte-identical (modulo the re-assigned group field) to a transaction the
 * wallet actually sent, or whose sender is not the requesting account. A
 * non-custodial wallet must never sign a transaction it did not build, so the
 * whole group is rejected rather than signed — this is the substitution
 * trust-anchor for fee delegation.
 */
export class FeeDelegationResponseMismatchError extends AppError {
    constructor(
        message = 'The fee-delegation server returned transactions that do not match the ones the wallet sent.',
    ) {
        super(message, {
            severity: ErrorSeverity.HIGH,
            category: ErrorCategory.TRANSACTIONS,
            recoverable: false,
        })
        this.name = 'FeeDelegationResponseMismatchError'
    }
}

/**
 * Thrown when the backend refuses to sponsor a transaction because its fee
 * delegator can't pay (unfunded, unconfigured, or without algod). Nothing is
 * wrong with the user's account or input, so it declares the copy itself.
 */
export class FeeDelegationUnavailableError extends AppError {
    constructor(originalError?: Error) {
        super(
            'The fee-delegation backend refused to sponsor this transaction.',
            {
                severity: ErrorSeverity.MEDIUM,
                category: ErrorCategory.TRANSACTIONS,
                recoverable: true,
                retryable: true,
                expected: true,
                titleKey: i18nKey('errors.fee_delegation.unavailable.title'),
                messageKey: i18nKey('errors.fee_delegation.unavailable.body'),
            },
            originalError,
        )
        this.name = 'FeeDelegationUnavailableError'
    }
}

/**
 * Thrown when a shared account asks for a sponsor. The sponsor's transaction is
 * signed when the group is built, so it can't wait for the co-signers.
 */
export class FeeDelegationSharedAccountError extends AppError {
    constructor() {
        super('A shared account cannot use fee delegation.', {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.TRANSACTIONS,
            recoverable: true,
            expected: true,
            titleKey: i18nKey('errors.fee_delegation.shared_account.title'),
            messageKey: i18nKey('errors.fee_delegation.shared_account.body'),
        })
        this.name = 'FeeDelegationSharedAccountError'
    }
}
