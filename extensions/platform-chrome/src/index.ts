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

// This package's source uses the ambient `chrome` global directly (no local
// imports) — its own tsconfig lists "chrome" in `types`, but downstream
// consumers whose tsconfig does NOT (e.g. apps/mobile) still pull
// this source into their tsc program via path-aliased imports. A `types`
// list is program-wide, but an explicit triple-slash reference is honored
// regardless of the consuming project's `types` list, so this keeps the
// package self-contained without forcing "chrome" back onto every consumer.
/// <reference types="chrome" />

export const name = '@perawallet/wallet-extension-platform-chrome'

export {
    WithChromePlatformExtension,
    WithChromePlatformExtension as WithPlatformExtension,
    type ChromePlatformExtension,
} from './extension'
export {
    ChromeDeviceInfoService,
    ChromeKeyValueStorageService,
} from './services'
// The service worker's push handlers need the same Firebase app the UI
// realms use; token acquisition and message receipt live in different realms.
export { getFirebaseApp } from './services/firebase-app'
export { getPlatformServices, hydratePlatform } from './resources'
export {
    AUTHENTICATED_KV_KEYS,
    isKvInStep,
    onExternalKvChange,
    sealLegacyKvRecords,
    setKvAuthKey,
} from './key-value-singleton'
export { kvRecordPayload } from './kv-record'
export { getSurface, type ExtensionSurface } from './surface'
export { isTrustedExtensionPageSender } from './trusted-sender'
export {
    ensureDeviceInstallationID,
    DEVICE_INSTALLATION_ID_STORAGE_KEY,
} from './device-installation-id'
export {
    DB_SCOPE,
    DB_CONTROL_SCOPE,
    encodeWireValues,
    decodeWireValues,
    isDbMessage,
    type DbMessage,
    type DbExecMessage,
    type DbExecResponse,
    type DbPingResponse,
    type DbMethod,
    type EnsureOffscreenMessage,
} from './database/protocol'
export {
    DatabaseHost,
    startDatabaseHost,
    setActiveDatabaseHost,
    getActiveDatabaseHost,
    type SqlExecutor,
} from './database/host'
export {
    SqlStatementTimeoutError,
    isSqlStatementTimeout,
} from './database/errors'
export {
    STORAGE_PROXY_SCOPE,
    STORAGE_EVENT_SCOPE,
    startStorageProxyHost,
    installOffscreenStorageShim,
    type StorageProxyMessage,
    type StorageProxyResponse,
    type StorageChangedBroadcast,
} from './storage-proxy'
