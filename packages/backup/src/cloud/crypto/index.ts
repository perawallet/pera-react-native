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

export {
    ARGON2ID_CONFIG,
    BACKUP_ID_PREFIX,
    HKDF_INFO_AUTH_SEED,
    HKDF_INFO_ENCRYPTION,
} from './constants'
export { backupIdToAddress } from './backupIdToAddress'
export { deriveBackupKeys } from './deriveBackupKeys'
export type { BackupKeys } from './deriveBackupKeys'
export {
    buildBackupRegisterMessage,
    buildBackupRegisterProof,
} from './buildBackupRegisterProof'
export type { BackupRegisterProof } from './buildBackupRegisterProof'
export {
    buildBackupRequestMessage,
    buildBackupRequestProof,
} from './buildBackupRequestProof'
export type { BackupRequestProof } from './buildBackupRequestProof'
export {
    WS_MESSAGE_PREFIX,
    buildBackupWebSocketMessage,
    buildBackupWebSocketToken,
} from './buildBackupWebSocketToken'
export {
    encryptItemPayload,
    decryptItemPayload,
    DecryptItemPayloadError,
} from './itemPayload'
export {
    hashItemAddress,
    createItemKeyHasher,
    withItemKeyHasher,
    ItemKeyHasherDisposedError,
} from './itemKeyHash'
export type {
    ItemKeyHash,
    ItemKeyHasher,
    DisposableItemKeyHasher,
} from './itemKeyHash'
export {
    BACKUP_SYNC_QR_TYPE,
    BACKUP_SYNC_QR_VERSION,
    BackupSyncQrError,
    BackupSyncQrOutdatedVersionError,
    BackupSyncQrUnsupportedVersionError,
    parseBackupSyncQr,
    serializeBackupSyncQr,
} from './syncQrPayload'
export type { BackupSyncQr } from './syncQrPayload'
export {
    BACKUP_SYNC_CODE_LENGTH,
    BackupSyncPairingStateError,
    BackupSyncQrWrongAttemptError,
    createBackupSyncReceiver,
    createBackupSyncSender,
} from './syncPairing'
export type {
    BackupSyncCheckResult,
    BackupSyncQrContents,
    BackupSyncReceiver,
    BackupSyncSender,
} from './syncPairing'
