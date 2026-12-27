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

export { canonicalJson, contentHash } from './canonicalize'
export {
    accountAddressesOf,
    accountBackupAddresses,
    buildAccountRecord,
    hasBackupChains,
    keylessBackupKindsOf,
} from './serializeAccountItems'
export { buildLocalItems } from './buildLocalItems'
export { buildLocalContactItems } from './buildLocalContactItems'
export { contactsFingerprint } from './contactsFingerprint'
export { reconcile } from './reconcile'
export { applyDeltas } from './applyDeltas'
export { pushDirty } from './pushDirty'
export {
    markAccountForBackup,
    importFromBackup,
    deleteFromBackup,
    holdAccountsInBackup,
    isBackupOfAnotherHolder,
    keepAccountInBackup,
    markContactForBackup,
    importContactFromBackup,
    deleteContactFromBackup,
    keepContactInBackup,
    reviewActionDeps,
} from './reviewActions'
export type { ReviewActionDeps } from './reviewActions'
export { syncBackup } from './syncBackup'
export { pullBackupDeltas } from './pullBackupDeltas'
export { serializeAccountForBackup } from './serializeAccountForBackup'
export { BackupWebSocketClient } from './webSocketClient'
export type {
    BackupSocketFactory,
    BackupWebSocketEvent,
    WebSocketLike,
} from './webSocketClient'
export {
    BackupSyncManager,
    initializeBackupSyncManager,
    getBackupSyncManager,
} from './backupSyncManager'
export type { BackupSyncManagerDeps } from './backupSyncManager'
export { suspendBackupSync } from './suspendBackupSync'
export { createBackupSyncStatePort } from './backupSyncStatePort'
export { backupBusyItemKey } from './busyItems'
export { createBackupSyncStoreSources } from './backupSyncStoreSources'
export {
    applyBackupSettings,
    readBackupSettings,
    subscribeBackupSettings,
} from './backupSettingsStores'
export type { BackupDeleteResult } from './reviewActions'
export {
    BackupWebSocketMessageType,
    BackupWebSocketMessageReject,
    backupWebSocketMessageSchema,
    parseBackupWebSocketMessage,
} from './webSocketMessage'
export type {
    BackupWebSocketMessage,
    ParsedBackupWebSocketMessage,
} from './webSocketMessage'
export { UnsupportedBackupAccountTypeError } from './types'
export type {
    BackupActionOutcome,
    BackupBackUpOutcome,
    BackupSyncSources,
    BackupSyncStatePort,
    SerializedItem,
    SerializedAccount,
    LocalItem,
    LocalSnapshot,
    SyncEngineDeps,
    SyncImportFn,
    ImportProgressFn,
    ImportSummary,
    ContactImportFn,
    ContactImportSummary,
    PulledContact,
    BackupPasskey,
    LocalPasskey,
    PulledPasskey,
    PasskeyImportFn,
    PasskeyImportSummary,
    PasskeySkipReason,
    SettingsImportFn,
    SerializeHdResolver,
    SerializeMnemonicResolver,
    SerializePrivateKeyResolver,
} from './types'
