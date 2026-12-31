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

export const name = '@perawallet/wallet-extension-provider'

export { Provider } from '@algorandfoundation/wallet-provider'
export type {
    ProviderOptions,
    Extension,
} from '@algorandfoundation/wallet-provider'
export * from './pera-provider'
export * from './context'
export * from './singleton'
export { refreshKeysFromOtherWindows } from './refreshKeysFromOtherWindows'
export {
    PASSKEY_MAIN_KEY_SCHEME,
    passkeyMainKeyId,
} from './keystore/passkeyMainKey'
export { DEVICE_SECRET_PREFIX } from './keystore/deviceSecretPrefix'
export { setKeystorePasskeyAnchorResolver } from './keystore/migrations/passkeyAnchorSeedResolver'
export {
    setEngineKeySource,
    type EngineKeySource,
} from './keystore/engineKeySource'
export type {
    LegacyCheckReport,
    LegacyDiscardReport,
    ResealReport,
} from './keystore/resealTypes'
/**
 * The `SubtleCrypto` the keystore engine runs on. Packages that seal records
 * for the native keystore take it from here rather than importing
 * react-native-quick-crypto themselves.
 */
export { subtle as keystoreSubtle } from './keystore/subtle'
export {
    readKeystoreMigrationLedger,
    resetKeystoreMigrationModule,
} from './keystore/migrationsLedger'
export {
    clearKeystoreSnapshots,
    forgetRemovedKeys,
    restoreKeystoreSnapshot,
    takeKeystoreSnapshot,
} from './keystore/migrations/keystoreSnapshot'
export {
    KEYSTORE_MIGRATION_MODULES,
    UPSTREAM_KEYSTORE_MODULE_ID,
    type KeystoreMigrationModuleDescriptor,
} from './keystore/keystoreMigrationModules'
export {
    compactKeystoreStorage,
    forgetKeystoreDamage,
    hasKeyMaterial,
    isEarlierKeystoreReadable,
    isKeyMaterialDamaged,
    isMasterKeyReadError,
    isReplacementKeystore,
    masterKeyDeferReason,
    isMoreThanDeviceSecretSealed,
    mayHaveLostKeyMaterial,
    nameInKeystore,
    namesInEveryKeystore,
    returnToEarlierKeystore,
    writePasskeyCredential,
} from './keystore/maintenance'
export { KeystoreLockedError } from './keystore/keystoreLockedError'
export {
    collectKeystoreDiagnostics,
    type FlatRecordDiagnostic,
    type KeystoreDiagnostics,
    type KeystoreRecordDiagnostic,
} from './keystore/keystoreDiagnostics'
export { isPasskeyCredentialType } from './keystore/passkeyCredentials/passkeyCredentialTypes'
export type { FlatProviderCredential } from './keystore/passkeyCredentials/splitProviderCredential'
export type { PasskeySplitResult } from './keystore/passkeyCredentials/splitFlatPasskeyCredentials'
