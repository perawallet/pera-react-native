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

export { KeystoreLockedError } from '@perawallet/wallet-extension-provider'

/**
 * The slot file exists but this device's hardware secret does not: a restore
 * onto a new phone, or a wiped Keychain. The slots cannot be opened here, so
 * the only way back is the recovery passphrase. Never mint a new secret over it.
 */
export class HardwareSecretMissingError extends AppError {
    constructor() {
        super('hardware secret is missing', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.HIGH,
            recoverable: false,
        })
    }
}

/** Replacing the secret would orphan every slot already sealed under it. */
export class HardwareSecretExistsError extends AppError {
    constructor() {
        super('hardware secret already exists', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.HIGH,
            recoverable: false,
        })
    }
}

/** Creating over existing slots would discard the only sealed copies of the master key. */
export class VaultExistsError extends AppError {
    constructor() {
        super('vault already exists', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.HIGH,
            recoverable: false,
        })
    }
}

/** The slot file is present but malformed. Refuse rather than reset: resetting would discard the only sealed copies of the master key. */
export class VaultUnreadableError extends AppError {
    constructor(reason: string) {
        super(`vault slot file is unreadable: ${reason}`, {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.CRITICAL,
            recoverable: false,
        })
    }
}

/** Biometrics stand in for the PIN on the lock screen, so they cannot exist without one. */
export class BiometricSlotNeedsPinError extends AppError {
    constructor() {
        super('a biometric slot needs a pin slot', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.MEDIUM,
            recoverable: true,
        })
    }
}

/** No autofill key has been made on this device yet: `ensureAutofillKey` makes one once the vault exists. */
export class AutofillKeyMissingError extends AppError {
    constructor() {
        super('autofill key is missing', {
            category: ErrorCategory.KMS,
            severity: ErrorSeverity.MEDIUM,
            recoverable: true,
            reportCode: 'vault.autofill-key-missing',
        })
    }
}
