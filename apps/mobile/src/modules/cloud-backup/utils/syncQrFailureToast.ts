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
    BackupSyncQrOutdatedVersionError,
    BackupSyncQrUnsupportedVersionError,
    BackupSyncQrWrongAttemptError,
} from '@perawallet/wallet-core-backup'
import type { useLanguage } from '@hooks/useLanguage'

type Translate = ReturnType<typeof useLanguage>['t']

type SyncQrFailureToastParams = {
    error: unknown
    /** The device doing the scanning. */
    role: 'sender' | 'receiver'
    t: Translate
}

type SyncQrFailureToast = {
    title: string
    body: string
    type: 'error'
}

const copyFor = ({
    error,
    role,
    t,
}: SyncQrFailureToastParams): Omit<SyncQrFailureToast, 'type'> => {
    if (error instanceof BackupSyncQrOutdatedVersionError) {
        return {
            title: t('cloud_backup.restore_scan.outdated_version_title'),
            body: t('cloud_backup.restore_scan.outdated_version_body'),
        }
    }
    if (error instanceof BackupSyncQrUnsupportedVersionError) {
        return {
            title: t('cloud_backup.restore_scan.unsupported_version_title'),
            body: t('cloud_backup.restore_scan.unsupported_version_body'),
        }
    }
    if (error instanceof BackupSyncQrWrongAttemptError) {
        return role === 'sender'
            ? {
                  title: t('cloud_backup.sync_devices.wrong_attempt_title'),
                  body: t('cloud_backup.sync_devices.wrong_attempt_body'),
              }
            : {
                  title: t('cloud_backup.restore_scan.wrong_attempt_title'),
                  body: t('cloud_backup.restore_scan.wrong_attempt_body'),
              }
    }
    return {
        title: t('cloud_backup.restore_scan.invalid_qr_title'),
        body:
            role === 'sender'
                ? t('cloud_backup.sync_devices.invalid_request_body')
                : t('cloud_backup.restore_scan.invalid_qr_body'),
    }
}

export const syncQrFailureToast = (
    params: SyncQrFailureToastParams,
): SyncQrFailureToast => ({ ...copyFor(params), type: 'error' })
