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
import { i18nKey } from '@perawallet/wallet-core-chain-contract'

// Raised by the cloud file stores, re-exported under the names the backup
// domain's call sites import them by.
export {
    GoogleDriveAuthFailedError,
    GoogleDriveNotConfiguredError,
    GoogleDriveUnreachableError,
    GooglePlayServicesUnavailableError,
    ICloudNotConfiguredError,
    ICloudUnavailableError,
    CloudFileNotDownloadedError as CredentialsFileNotDownloadedError,
    CloudFileNotFoundError as CredentialsFileNotFoundError,
} from '@perawallet/wallet-extension-platform'

// The backup can be turned off while a sheet or a PIN prompt is still open, so
// reaching the save with nothing to write is a race the user can lose, not a bug.
export class NoBackupCredentialsError extends AppError {
    constructor(message = 'No backup credentials are stored on this device') {
        super(message, {
            category: ErrorCategory.STORAGE,
            severity: ErrorSeverity.LOW,
            expected: true,
            messageKey: i18nKey(
                'cloud_backup.store_credentials.no_credentials',
            ),
        })
    }
}

// The draft holding the phrase and the derived keys dies with the setup
// screens, so finding it gone is a race the user can lose, not a defect.
export class BackupDraftMissingError extends AppError {
    constructor(message = 'Cloud backup draft credentials are missing') {
        super(message, {
            category: ErrorCategory.STORAGE,
            severity: ErrorSeverity.LOW,
            expected: true,
            messageKey: i18nKey('cloud_backup.enable.error'),
        })
    }
}

// Deliberately not `expected`: registration is addressed to one device, so
// reaching it without an id is our bug and must keep reporting.
export class BackupDeviceIdUnavailableError extends AppError {
    constructor(message = 'Device ID is unavailable') {
        super(message, {
            category: ErrorCategory.STORAGE,
            severity: ErrorSeverity.LOW,
            messageKey: i18nKey('cloud_backup.enable.error'),
        })
    }
}

// Deliberately not `expected`: registration derives from a salt Pera generated,
// so a malformed one there is our bug. Restore wraps its typed-key case in an
// expected `CloudBackupRestoreError` instead.
export class MalformedBackupEncryptionKeyError extends AppError {
    constructor(message = 'Backup encryption key is not a usable salt') {
        super(message, {
            category: ErrorCategory.VALIDATION,
            severity: ErrorSeverity.LOW,
        })
    }
}

export class InvalidCredentialsFileError extends AppError {
    constructor(message = 'Not a backup credentials file') {
        super(message, {
            category: ErrorCategory.STORAGE,
            severity: ErrorSeverity.LOW,
            expected: true,
            messageKey: i18nKey('cloud_backup.restore.import_invalid_file'),
        })
    }
}

// A file iCloud hasn't downloaded, or a provider refusing the read, is the
// device's state, not a fault, so it files no crash report.
export class UnreadableCredentialsFileError extends AppError {
    constructor(originalError?: Error) {
        super(
            'The picked backup credentials file could not be read',
            {
                category: ErrorCategory.STORAGE,
                severity: ErrorSeverity.LOW,
                expected: true,
                messageKey: i18nKey(
                    'cloud_backup.restore.import_unreadable_file',
                ),
            },
            originalError,
        )
    }
}

export class UnsupportedCredentialsFileError extends AppError {
    constructor(message = 'Backup credentials file needs a newer app') {
        super(message, {
            category: ErrorCategory.STORAGE,
            severity: ErrorSeverity.LOW,
            expected: true,
            messageKey: i18nKey(
                'cloud_backup.restore.import_unsupported_version',
            ),
        })
    }
}
