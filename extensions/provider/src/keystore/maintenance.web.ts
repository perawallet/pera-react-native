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

import type { Key } from '@algorandfoundation/keystore-core'
import { createIndexedDBDriver } from '@algorandfoundation/keystore-web'
import {
    readAbsent,
    type Optional,
    type ReadFailureReason,
} from '@perawallet/wallet-core-shared'
import { resolveEngineKey } from './engineKeySource'
import type { MasterKeyFault, MasterKeyStatus } from './maintenance'
import type { QuantumMaterialRepairResult } from './repairQuantumMaterial'
import type { SpareKeyOutcome } from './spareKey'
import type { PQDerivation } from './pqDerivation'
import type { PasskeySplitResult } from './passkeyCredentials/splitFlatPasskeyCredentials'
import type { FlatProviderCredential } from './passkeyCredentials/splitProviderCredential'

/**
 * Web build of the keystore maintenance surface. These operations are
 * native-only and no-op here, each for its own reason — not merely because the
 * MMKV primitives are missing:
 *
 * - **Reconcile** exists because Android's passkey credential provider writes
 *   to the keystore from a second process. The extension's other pages do write
 *   the same IndexedDB; {@link readSharedKeys} covers those.
 * - **Material repair** re-mints Falcon children whose sealed material predates
 *   keystore custody. That state only exists on device, where quantum signing
 *   used to re-derive from the seed each time.
 * - **Passkey credential split and material lookups** serve the Android
 *   credential provider's records. The extension's passkeys live in
 *   keystore-web and hold no material of their own.
 * - **Master-key check** reads the Keychain copies of a key web does not have;
 *   with no sealed material to open it never runs.
 * - **Storage wipe** deletes the MMKV records and master-key copies. Web keeps
 *   its engine key in the vault, which `destroyVault` removes.
 *
 * Returning a zeroed result rather than throwing is deliberate: the bootstrap
 * calls this unconditionally and only logs when a count is non-zero, so web
 * stays silent instead of reporting work it did not do.
 */

export const readPersistedKeys = (): {
    keys: Key[]
    failedIds: string[]
} => ({ keys: [], failedIds: [] })

let metadataReader: Optional<ReturnType<typeof createIndexedDBDriver>>

/**
 * Every key in IndexedDB, including those another extension page wrote since
 * this one loaded. Metadata is not sealed, so it works with the wallet locked.
 */
export const readSharedKeys = async (): Promise<Key[]> => {
    metadataReader ??= createIndexedDBDriver({
        host: globalThis.crypto.subtle,
        masterKey: resolveEngineKey,
    })
    const reader = metadataReader
    try {
        await reader.ready
        return await reader.listMeta()
    } catch (error) {
        // A failed open stays failed, so the next read needs a new one.
        if (metadataReader === reader) metadataReader = undefined
        throw error
    }
}

export const runMaterialRepair = async (_deps: {
    keys: () => Key[]
    regenerate: (
        childId: string,
        parentKeyId: string,
        derivation: PQDerivation,
    ) => Promise<void>
}): Promise<QuantumMaterialRepairResult> => ({ repaired: 0, failed: 0 })

export const runPasskeyCredentialSplit =
    async (): Promise<PasskeySplitResult> => ({
        split: [],
        normalized: [],
        failed: [],
    })

export const hasKeyMaterial = (_id: string): boolean => false

export const mayHaveLostKeyMaterial = (_id: string): boolean => false

export const isKeyMaterialDamaged = async (_id: string): Promise<boolean> =>
    false

export const isKeystoreFileUnopened = (): boolean => false

export const forgetKeystoreDamage = (): void => {}

export const hasSealedMaterial = (): boolean => false

export const isOnlyDeviceSecretSealed = (): boolean => false

export const isMoreThanDeviceSecretSealed = (): boolean => false

export const removeUnreadableDeviceSecrets = (
    _copyFaults: readonly MasterKeyFault[],
): boolean => false

export const readMasterKeyStatus = async (): Promise<MasterKeyStatus> => ({
    result: readAbsent(),
    copyFaults: [],
})

export const discardUnreadableMasterKey = async (): Promise<boolean> => false

export const recoverMasterKeyFromSpare = async (): Promise<SpareKeyOutcome> =>
    'absent'

export const isReplacementKeystore = (): boolean => false

export const nameInKeystore = (name: string): string => name

export const namesInEveryKeystore = (name: string): string[] => [name]

export const openReplacementKeystore = (): boolean => false

export const isEarlierKeystoreReadable = async (): Promise<boolean> => false

export const returnToEarlierKeystore = async (): Promise<boolean> => false

export const isMasterKeyReadError = (_error: unknown): boolean => false

export const masterKeyDeferReason = (_error: unknown): ReadFailureReason =>
    'unknown'

export const writePasskeyCredential = async (
    _masterKey: Uint8Array,
    _id: string,
    _record: FlatProviderCredential,
): Promise<void> => {
    throw new Error(
        'passkey credentials are written by the native provider only',
    )
}

/** keystore-web's IndexedDB is reachable only through its engine. */
export const clearKeystoreStorage = (): boolean => false

export const compactKeystoreStorage = (): void => {}

export const wipeKeystoreStorage = async (): Promise<void> => {}
