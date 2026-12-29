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

export * from './api'
export * from './credentials'
export * from './hooks'
export * from './models'
export * from './restore'
export * from './store'
export * from './sync'
export { backupIdToAddress } from './crypto/backupIdToAddress'
export { deriveBackupKeys } from './crypto/deriveBackupKeys'
export type { BackupKeys } from './crypto/deriveBackupKeys'
export {
    BACKUP_SYNC_QR_TYPE,
    BACKUP_SYNC_QR_VERSION,
    BackupSyncQrError,
    BackupSyncQrOutdatedVersionError,
    BackupSyncQrUnsupportedVersionError,
    parseBackupSyncQr,
    serializeBackupSyncQr,
} from './crypto/syncQrPayload'
export type { BackupSyncQr } from './crypto/syncQrPayload'
export {
    BACKUP_SYNC_CODE_LENGTH,
    BackupSyncPairingStateError,
    BackupSyncQrWrongAttemptError,
    createBackupSyncReceiver,
    createBackupSyncSender,
} from './crypto/syncPairing'
export type {
    BackupSyncCheckResult,
    BackupSyncQrContents,
    BackupSyncReceiver,
    BackupSyncSender,
} from './crypto/syncPairing'
