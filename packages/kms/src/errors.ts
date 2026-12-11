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
    type ErrorMetadata,
    ErrorSeverity,
} from '@perawallet/wallet-core-shared'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'

/**
 * Base kms error
 */
export class KeyManagementError extends AppError {
    constructor(
        message: string,
        originalError?: Error,
        metadata?: Partial<ErrorMetadata>,
    ) {
        super(
            message,
            {
                severity: ErrorSeverity.HIGH,
                category: ErrorCategory.KMS,
                retryable: false,
                messageKey: i18nKey('errors.kms.generic'),
                ...metadata,
            },
            originalError,
        )
    }
}

/**
 * Some error occurred using a key
 */
export class KeyAccessError extends KeyManagementError {
    constructor(originalError?: Error) {
        super('Failed to access the signing key', originalError, {
            messageKey: i18nKey('errors.kms.key_access_error'),
        })
    }
}

/**
 * Key not found in secure storage
 */
export class KeyNotFoundError extends KeyManagementError {
    constructor(keyId: string) {
        super('The specified key was not found.', undefined, {
            severity: ErrorSeverity.CRITICAL,
            messageKey: i18nKey('errors.kms.key_not_found'),
            params: { keyId },
        })
    }
}

/**
 * Key not found in secure storage
 */
export class InvalidKeyError extends KeyManagementError {
    constructor(keyId: string) {
        super('The specified key is invalid.', undefined, {
            severity: ErrorSeverity.CRITICAL,
            messageKey: i18nKey('errors.kms.invalid_key'),
            params: { keyId },
        })
    }
}

/**
 * An invalid recovery phrase. Reportable by default: the kms utilities also run
 * on phrases we generated or stored, where a bad checksum is our defect. Only
 * the entry point that took the phrase from the user marks it expected, via
 * {@link asUserEnteredMnemonicError}.
 */
export class InvalidMnemonicError extends AppError {
    constructor(
        readonly scheme: 'BIP39' | 'algo25',
        readonly fault: 'checksum' | 'encoding',
        options: { isUserEntered?: boolean } = {},
    ) {
        super(`Invalid ${scheme} mnemonic ${fault}`, {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.VALIDATION,
            retryable: false,
            expected: options.isUserEntered === true,
        })
    }
}

export const asUserEnteredMnemonicError = (error: unknown): unknown =>
    error instanceof InvalidMnemonicError
        ? new InvalidMnemonicError(error.scheme, error.fault, {
              isUserEntered: true,
          })
        : error

/**
 * A Universal Wallet whose entropy record is missing or unreadable: no passphrase
 * and no EVM keys, though Algorand signing (the XHD root) still works.
 */
export class MissingEntropyError extends KeyManagementError {
    constructor(seedKeyId: string, originalError?: Error) {
        super('HD seed is missing its entropy secret', originalError, {
            messageKey: i18nKey('errors.kms.missing_entropy'),
            params: { seedKeyId },
        })
    }
}

/** The passphrase entered to restore a wallet's entropy is invalid or derives a different wallet. */
export class PassphraseMismatchError extends KeyManagementError {
    constructor(seedKeyId: string) {
        super('The passphrase does not match this wallet', undefined, {
            severity: ErrorSeverity.MEDIUM,
            messageKey: i18nKey('errors.kms.passphrase_mismatch'),
            params: { seedKeyId },
        })
    }
}
