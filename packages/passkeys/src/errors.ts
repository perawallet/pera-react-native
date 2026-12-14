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
 * Thrown when a passkey hook is invoked but the provider was constructed
 * without the passkey autofill extension. This typically indicates a
 * misconfigured `PeraProvider` composition.
 */
export class PasskeyAutofillUnavailableError extends AppError {
    constructor() {
        super(
            'PasskeyAutofillService is not registered on the provider. Compose WithPasskeyAutofill into PeraProvider.',
            { category: ErrorCategory.UNKNOWN, recoverable: false },
        )
        this.name = 'PasskeyAutofillUnavailableError'
    }
}

/**
 * Thrown when removing a passkey fails because the keystore reports the key
 * as missing. Surfaced from the remove-mutation so the UI can show a
 * "passkey was already deleted" state rather than an opaque error.
 */
export class PasskeyKeyNotFoundError extends AppError {
    constructor(public readonly keyId: string) {
        super(`No keystore key found for credential id ${keyId}`, {
            severity: ErrorSeverity.LOW,
            category: ErrorCategory.KMS,
        })
        this.name = 'PasskeyKeyNotFoundError'
    }
}

/** The steps that read the master key outside the native bootstrap calls. */
export type PasskeyMasterKeyStep =
    | 'bootstrapPasskeyAutofill'
    | 'mintPasskeyMainKey'

/** The native bootstrap calls that `bootstrapPasskeyAutofill` can abort on. */
export type PasskeyBootstrapStep =
    | 'setRegistrationParentKeyId'
    | 'setMasterKey'
    | 'setMainKeyId'
    | 'setHdRootKeyId'
    | 'configureIntentActions'
    | 'refreshCredentialIdentities'

/**
 * A native bootstrap step that rejected. Expo native-module rejections have no
 * JS frames, so Crashlytics would merge every step (and unrelated native
 * failures) into one issue; the per-step `reportCode` is the grouping key.
 */
export class PasskeyAutofillBootstrapError extends AppError {
    constructor(
        public readonly step: PasskeyBootstrapStep,
        originalError: Error,
    ) {
        super(
            originalError.message,
            {
                category: ErrorCategory.KMS,
                reportCode: `passkeys.bootstrap.${step}`,
            },
            originalError,
        )
        this.name = 'PasskeyAutofillBootstrapError'
    }
}

/**
 * The master key couldn't be read while a passkey step needed it. Carries only
 * the fault name, never the raw Keychain message, and the per-reason
 * `reportCode` is the grouping key.
 */
export class PasskeyMasterKeyUnreadableError extends AppError {
    constructor(
        public readonly step: PasskeyMasterKeyStep,
        public readonly reason: string,
    ) {
        super(`passkey ${step} could not read the master key: ${reason}`, {
            category: ErrorCategory.KMS,
            reportCode: `passkeys.master_key.${reason}`,
        })
        this.name = 'PasskeyMasterKeyUnreadableError'
    }
}
