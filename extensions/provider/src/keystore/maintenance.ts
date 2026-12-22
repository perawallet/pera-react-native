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
import {
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    decode,
    destroyMasterKey,
    readMasterKey,
    storage as keystoreStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    logger,
    readAbsent,
    readFailed,
    readValue,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import {
    repairQuantumMaterial,
    type QuantumMaterialRepairResult,
} from './repairQuantumMaterial'
import type { PQDerivation } from './pqDerivation'
import {
    isMasterKeyReadError,
    masterKeyCopyFaults,
    masterKeyDeferReason,
    masterKeyReadReason,
    type MasterKeyFault,
} from './migrations/keychainFault'
import { subtle } from './subtle'
import {
    splitFlatPasskeyCredentials,
    type PasskeySplitResult,
} from './passkeyCredentials/splitFlatPasskeyCredentials'
import {
    splitProviderCredential,
    type FlatProviderCredential,
} from './passkeyCredentials/splitProviderCredential'
import { writeSplitProviderCredential } from './passkeyCredentials/splitCredentialStorage'

export { isMasterKeyReadError, masterKeyDeferReason }
export type { MasterKeyFault } from './migrations/keychainFault'

/**
 * One-off repairs of the on-disk keystore, and the only place in the provider
 * that touches the native keystore's storage primitives directly. It has a
 * `.web.ts` sibling because it is MMKV-shaped and has no meaning in the
 * browser build, where material lives in IndexedDB under keystore-web's own
 * master key.
 */

export type PersistedKeysResult = {
    keys: Key[]
    /** `k/`-prefixed storage keys whose records were present but undecodable. */
    failedIds: string[]
}

/**
 * Every key currently persisted, read straight from storage. An undecodable
 * record is skipped rather than aborting the whole pass, but reported in
 * `failedIds`: the engine's strict hydration will refuse that same record on
 * the next launch, so callers must be able to surface it while the app still
 * boots.
 */
export const readPersistedKeys = (): PersistedKeysResult => {
    const keys: Key[] = []
    const failedIds: string[] = []

    for (const storageKey of keystoreStorage.getAllKeys()) {
        if (!storageKey.startsWith(METADATA_PREFIX)) continue
        const raw = keystoreStorage.getString(storageKey)
        if (!raw) continue

        // `decode` also tolerates the pre-unification legacy payload, but the
        // engine's hydration (`listMeta`) is strict new-format-only. Reject
        // anything non-JSON here too, so this pass can never accept a record
        // that `keystore.ready` will refuse.
        if (!raw.startsWith('{')) {
            failedIds.push(storageKey)
            continue
        }

        try {
            keys.push(decode(raw) as Key)
        } catch {
            failedIds.push(storageKey)
        }
    }

    return { keys, failedIds }
}

/** Every key in storage, whichever extension page wrote it; see the web build. */
export const readSharedKeys = async (): Promise<Key[]> =>
    readPersistedKeys().keys

/** Binds {@link repairQuantumMaterial} to the live keystore's storage. */
export const runMaterialRepair = (deps: {
    keys: () => Key[]
    regenerate: (
        childId: string,
        parentKeyId: string,
        derivation: PQDerivation,
    ) => Promise<void>
}): Promise<QuantumMaterialRepairResult> =>
    repairQuantumMaterial({
        keys: deps.keys,
        storage: keystoreStorage,
        regenerate: deps.regenerate,
    })

/** Binds {@link splitFlatPasskeyCredentials} to the live keystore storage. */
export const runPasskeyCredentialSplit = (): Promise<PasskeySplitResult> =>
    splitFlatPasskeyCredentials({
        storage: keystoreStorage,
        subtle,
        masterKeyForRead: () => readMasterKey(),
    })

export type MasterKeyStatus = {
    readonly result: ReadResult<true>
    /** The fault of each copy the read gave up on, in read order. */
    readonly copyFaults: readonly MasterKeyFault[]
}

/** Whether any sealed `m/` record is in keystore storage. */
export const hasSealedMaterial = (): boolean =>
    keystoreStorage.getAllKeys().some(key => key.startsWith(MATERIAL_PREFIX))

/**
 * Reads the master key only to learn whether it can be read, and zeroes it
 * before returning. Never mints one: it calls `readMasterKey` and nothing else.
 */
export const readMasterKeyStatus = async (): Promise<MasterKeyStatus> => {
    let masterKey: Uint8Array
    try {
        masterKey = await readMasterKey()
    } catch (error) {
        const copyFaults = masterKeyCopyFaults(error)
        if (copyFaults.every(fault => fault === 'missing')) {
            return { result: readAbsent(), copyFaults }
        }
        return {
            result: readFailed(masterKeyReadReason(copyFaults)),
            copyFaults,
        }
    }
    masterKey.fill(0)
    return { result: readValue(true), copyFaults: [] }
}

// Faults that mean a copy won't come back; `locked`, `unavailable` and
// `unknown` can clear, so they never lead to a delete. A `missing` copy next to
// one of them is fine, but missing alone is no unreadable key at all.
const BROKEN_MASTER_KEY_FAULTS: ReadonlySet<MasterKeyFault> = new Set([
    'undecryptable',
    'corrupt',
])

/**
 * Deletes every copy of a master key that can't be decrypted while the keystore
 * holds no record at all, so the engine's next write mints a new one. A key
 * that seals nothing has nothing to lose, and the engine mints only on a
 * missing key, so leaving it would fail every later write. Returns whether it
 * deleted.
 *
 * The entry is the master key (`app-secret-tee`, then `app-secret`), present
 * with its Keystore key and not empty or half written: "Attempt to get length
 * of null array" is the platform cipher failing inside AndroidKeyStore.
 */
export const discardUnreadableMasterKey = async (): Promise<boolean> => {
    if (keystoreStorage.getAllKeys().length > 0) return false
    const { result, copyFaults } = await readMasterKeyStatus()
    if (result.status !== 'failed') return false
    const isOnlyBrokenOrMissing = copyFaults.every(
        fault => fault === 'missing' || BROKEN_MASTER_KEY_FAULTS.has(fault),
    )
    if (
        !isOnlyBrokenOrMissing ||
        !copyFaults.some(fault => BROKEN_MASTER_KEY_FAULTS.has(fault))
    ) {
        return false
    }
    // A write during the read seals records under this key.
    if (keystoreStorage.getAllKeys().length > 0) return false
    await destroyMasterKey()
    return true
}

/** Whether `id` has sealed material of its own under `m/<id>`. */
export const hasKeyMaterial = (id: string): boolean =>
    keystoreStorage.getString(MATERIAL_PREFIX + id) !== undefined

/**
 * Writes a passkey credential in the split layout the Android provider reads.
 * Throws, leaving nothing behind, when the record could never be listed from
 * `k/` or does not read back.
 */
export const writePasskeyCredential = async (
    masterKey: Uint8Array,
    id: string,
    record: FlatProviderCredential,
): Promise<void> => {
    const split = splitProviderCredential(id, record)
    if (split === undefined) {
        throw new Error(
            `passkey credential ${id} cannot be stored in the split layout`,
        )
    }
    await writeSplitProviderCredential(
        { storage: keystoreStorage, subtle },
        masterKey,
        id,
        split,
    )
}

/**
 * Removes every keystore record straight from storage, for when the engine's
 * own `clear()` cannot run. Returns whether none remain.
 */
export const clearKeystoreStorage = (): boolean => {
    keystoreStorage.clearAll()
    // MMKV appends rather than overwrites; compacting drops the old bytes.
    keystoreStorage.trim()
    return keystoreStorage.getAllKeys().length === 0
}

/**
 * Empties the keystore's MMKV instance and deletes every copy of its master key, so
 * nothing sealed before a wipe can be opened after it. The engine's own
 * `clear()` removes only `m/` and `k/` records and keeps the key, leaving
 * flat records a layout migration declined to adopt readable.
 *
 * Records go first: the engine mints a new master key only while this MMKV is
 * empty, so a deleted key over a surviving record would fail every later
 * write. A key that outlives its records seals nothing, so failing to delete
 * it is logged rather than failing the wipe for good.
 */
export const wipeKeystoreStorage = async (): Promise<void> => {
    if (!clearKeystoreStorage()) {
        throw new Error('Keystore records remain after clearing storage')
    }
    try {
        await destroyMasterKey()
    } catch (error) {
        logger.warn('Keystore master key outlived the wipe', { error })
    }
    // A write that landed during the await is sealed by the destroyed key.
    if (keystoreStorage.getAllKeys().length > 0) clearKeystoreStorage()
}
