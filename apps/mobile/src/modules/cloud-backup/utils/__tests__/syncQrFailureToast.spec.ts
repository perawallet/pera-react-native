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
    BackupSyncQrError,
    BackupSyncQrOutdatedVersionError,
    BackupSyncQrUnsupportedVersionError,
    BackupSyncQrWrongAttemptError,
} from '@perawallet/wallet-core-backup'
import { syncQrFailureToast } from '../syncQrFailureToast'

const t = ((key: string) => key) as Parameters<
    typeof syncQrFailureToast
>[0]['t']

const OUTDATED = [
    'cloud_backup.restore_scan.outdated_version_title',
    'cloud_backup.restore_scan.outdated_version_body',
] as const
const UNSUPPORTED = [
    'cloud_backup.restore_scan.unsupported_version_title',
    'cloud_backup.restore_scan.unsupported_version_body',
] as const

describe('syncQrFailureToast', () => {
    test.each([
        ['sender', new BackupSyncQrOutdatedVersionError(1), OUTDATED],
        ['receiver', new BackupSyncQrOutdatedVersionError(1), OUTDATED],
        ['sender', new BackupSyncQrUnsupportedVersionError(3), UNSUPPORTED],
        ['receiver', new BackupSyncQrUnsupportedVersionError(3), UNSUPPORTED],
        [
            'sender',
            new BackupSyncQrWrongAttemptError(),
            [
                'cloud_backup.sync_devices.wrong_attempt_title',
                'cloud_backup.sync_devices.wrong_attempt_body',
            ],
        ],
        [
            'receiver',
            new BackupSyncQrWrongAttemptError(),
            [
                'cloud_backup.restore_scan.wrong_attempt_title',
                'cloud_backup.restore_scan.wrong_attempt_body',
            ],
        ],
        [
            'sender',
            new BackupSyncQrError(),
            [
                'cloud_backup.restore_scan.invalid_qr_title',
                'cloud_backup.sync_devices.invalid_request_body',
            ],
        ],
        [
            'receiver',
            new BackupSyncQrError(),
            [
                'cloud_backup.restore_scan.invalid_qr_title',
                'cloud_backup.restore_scan.invalid_qr_body',
            ],
        ],
    ] as const)('tells the %s about %o', (role, error, [title, body]) => {
        expect(syncQrFailureToast({ error, role, t })).toEqual({
            title,
            body,
            type: 'error',
        })
    })
})
