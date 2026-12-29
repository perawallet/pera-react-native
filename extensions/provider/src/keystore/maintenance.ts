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
    KEYSTORE_GENERATION,
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    decode,
    destroyMasterKey,
    latestKeystoreGeneration,
    nameInGeneration,
    openData,
    readMasterKey,
    readMasterKeyOfGeneration,
    restoreMasterKey,
    sealData,
    selectKeystoreGeneration,
    storage as keystoreStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    logger,
    readAbsent,
    readFailed,
    readValue,
    type Nullable,
    type Optional,
    type ReadResult,
} from '@perawallet/wallet-core-shared'
import {
    repairQuantumMaterial,
    type QuantumMaterialRepairResult,
} from './repairQuantumMaterial'
import type { PQDerivation } from './pqDerivation'
import { DEVICE_SECRET_PREFIX } from './deviceSecretPrefix'
import {
    discardPreservedKeystoreFiles,
    forgetKeystoreFileDamage,
    openKeystoreFile,
    wasKeystoreFileDamaged,
    type KeystoreFile,
} from './keystoreFiles'
import { isFlatCandidate } from './migrations/flatCandidate'
import {
    isMasterKeyReadError,
    masterKeyCopyFaults,
    masterKeyDeferReason,
    masterKeyReadReason,
    type MasterKeyFault,
} from './migrations/keychainFault'
import { wipeBytes } from './migrations/sealing'
import type { SpareKeyOutcome } from './spareKey'
import {
    KEYSTORE_DAMAGED_NOTE,
    PERA_MIGRATIONS_MMKV_ID,
    peraMigrationNoteStore,
} from './migrationsLedger'
import { overwriteFreedSpace } from './overwriteFreedSpace'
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

// A flat record counts as sealed.
const sealedKeys = (): string[] =>
    keystoreStorage
        .getAllKeys()
        .filter(key => key.startsWith(MATERIAL_PREFIX) || isFlatCandidate(key))

const isDeviceSecret = (key: string): boolean =>
    key.startsWith(MATERIAL_PREFIX + DEVICE_SECRET_PREFIX)

/** Whether anything is sealed besides device secrets. */
export const isMoreThanDeviceSecretSealed = (): boolean =>
    !sealedKeys().every(isDeviceSecret)

/**
 * Whether device secrets are all that is sealed. False when nothing is: an
 * empty listing can be a failed read.
 */
export const isOnlyDeviceSecretSealed = (): boolean => {
    const sealed = sealedKeys()
    return sealed.length > 0 && sealed.every(isDeviceSecret)
}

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

/**
 * Puts the passkey module's copy of the master key back when the wallet's own
 * copies can't be used. A copy that opens only part of the records is taken only
 * when nothing else is stored, because it could hide a key that reads again
 * later. Deletes nothing.
 */
export const recoverMasterKeyFromSpare = async (
    readSpare: () => Promise<Nullable<Uint8Array>>,
    copyFaults: readonly MasterKeyFault[],
): Promise<SpareKeyOutcome> => {
    let spare: Nullable<Uint8Array>
    try {
        spare = await readSpare()
    } catch {
        return 'unreadable'
    }
    if (spare === null) return 'absent'
    try {
        const payloads = keystoreStorage
            .getAllKeys()
            .filter(key => key.startsWith(MATERIAL_PREFIX))
            .map(key => keystoreStorage.getString(key))
        let opened = 0
        for (const payload of payloads) {
            try {
                await openData(subtle, spare, payload ?? '')
                opened += 1
            } catch {
                // Counted below: a record that doesn't open is what is being measured.
            }
        }
        if (opened === 0) return 'opens-none'
        const isPartial = opened < payloads.length
        if (isPartial && copyFaults.some(fault => fault !== 'missing')) {
            return 'opens-some'
        }
        try {
            await restoreMasterKey(spare)
        } catch {
            return 'not-stored'
        }
        return isPartial ? 'restored-some' : 'restored'
    } finally {
        wipeBytes(spare)
    }
}

/** Whether this wallet runs on a store opened because an earlier one lost its key. */
export const isReplacementKeystore = (): boolean => KEYSTORE_GENERATION > 1

/**
 * The name under which state tied to keystore secrets, such as a backup's id, is
 * stored, so it is never paired with the secrets of another store.
 */
export const nameInKeystore = (name: string): string => nameInGeneration(name)

/** `nameInKeystore` for every store there has been, so a wipe reaches all. */
export const namesInEveryKeystore = (name: string): string[] =>
    Array.from({ length: latestKeystoreGeneration() }, (_, index) =>
        nameInGeneration(name, index + 1),
    )

/**
 * Opens the store after this one at the next launch: an empty one, or the one
 * already in use when this key was lost before. Nothing in this store or its
 * Keychain entries changes, so its records still open if the key returns.
 */
export const openReplacementKeystore = (): boolean =>
    selectKeystoreGeneration(KEYSTORE_GENERATION + 1)

const KEYSTORE_MMKV_ID = 'keystore'
const KEYSTORE_POINTER_MMKV_IDS = [
    'keystore-generation',
    'keystore-generation-copy',
]

const openGeneration = (generation: number): KeystoreFile => {
    const id = nameInGeneration(KEYSTORE_MMKV_ID, generation)
    const storage = openKeystoreFile(id, {
        mode: 'multi-process',
        needsCopy: true,
    })
    // Read once that store is in use again.
    if (wasKeystoreFileDamaged(id)) {
        notesOf(generation).set(KEYSTORE_DAMAGED_NOTE, 'true')
    }
    return storage
}

const opensAnyRecord = async (
    storage: Pick<KeystoreFile, 'getAllKeys' | 'getString'>,
    masterKey: Uint8Array,
): Promise<boolean> => {
    const sealed = storage
        .getAllKeys()
        .filter(key => key.startsWith(MATERIAL_PREFIX))
    for (const key of sealed) {
        try {
            await openData(subtle, masterKey, storage.getString(key) ?? '')
            return true
        } catch {
            // Tried on the next record: one damaged record doesn't mean a wrong key.
        }
    }
    return false
}

type OtherKeystore = {
    generation: number
    storage: KeystoreFile
    masterKey: Uint8Array
}

const openReadableKeystore = async (
    generation: number,
): Promise<Optional<OtherKeystore>> => {
    const masterKey = await readMasterKeyOfGeneration(generation)
    if (masterKey === undefined) return undefined
    let isReadable = false
    try {
        const storage = openGeneration(generation)
        isReadable = await opensAnyRecord(storage, masterKey)
        return isReadable ? { generation, storage, masterKey } : undefined
    } finally {
        if (!isReadable) wipeBytes(masterKey)
    }
}

const notesOf = (generation: number): KeystoreFile =>
    openKeystoreFile(nameInGeneration(PERA_MIGRATIONS_MMKV_ID, generation))

// On a later store that a return had to skip because its key didn't read. Only
// those are looked at again: one whose keys were brought along still holds the
// keys of wallets removed since, and those must not come back.
const LEFT_BEHIND_NOTE = 'left-behind'

/**
 * A store not in use whose keys can be had again. Earlier ones come first, newest
 * to oldest, so a return steps back through every store that opens and each one's
 * keys come along.
 */
const readOtherKeystore = async (): Promise<Optional<OtherKeystore>> => {
    for (
        let generation = KEYSTORE_GENERATION - 1;
        generation >= 1;
        generation -= 1
    ) {
        const earlier = await openReadableKeystore(generation)
        if (earlier) return earlier
    }
    for (
        let generation = KEYSTORE_GENERATION + 1;
        generation <= latestKeystoreGeneration();
        generation += 1
    ) {
        if (notesOf(generation).getString(LEFT_BEHIND_NOTE) === undefined) {
            continue
        }
        const leftBehind = await openReadableKeystore(generation)
        if (leftBehind) return leftBehind
    }
    return undefined
}

/** Whether a store this one replaced, or a return skipped, can be opened again. */
export const isEarlierKeystoreReadable = async (): Promise<boolean> => {
    const other = await readOtherKeystore()
    wipeBytes(other?.masterKey)
    return other !== undefined
}

// The app's own secrets, such as the PIN record and the biometric token, and the
// card session: proof of who set the PIN, not wallet keys.
const APP_SECRET_ID_PREFIXES = ['pera.', 'baanx-']
// Useless without the backup id, which `nameInKeystore` keeps with this store.
const CLOUD_BACKUP_ID_PREFIX = 'cloud-backup/'
const APP_PIN_KEY = `${METADATA_PREFIX}pera.pinCode`

const recordId = (key: string): string =>
    key.startsWith(METADATA_PREFIX) || key.startsWith(MATERIAL_PREFIX)
        ? key.slice(METADATA_PREFIX.length)
        : key

const isAppSecret = (key: string): boolean =>
    APP_SECRET_ID_PREFIXES.some(prefix => recordId(key).startsWith(prefix))

// Metadata after its material: the engine lists a key by it, so a stop in between
// never lists a key whose secret isn't there. The PIN comes last of all, so a stop
// seldom leaves one behind, which a retry would keep over a PIN changed since.
const copyOrder = (key: string): number =>
    (isAppSecret(key) ? 2 : 0) + (key.startsWith(METADATA_PREFIX) ? 1 : 0)

/**
 * Goes back to the earlier store at the next launch, taking the keys made since
 * along. The earlier store keeps its own PIN: a PIN set here proves only the
 * device passcode, so it must not open the older keys. Adds only what that store
 * lacks and deletes nothing, and moves only once everything is there. With no
 * earlier store to go back to, a skipped later one's keys are added to this one.
 */
export const returnToEarlierKeystore = async (): Promise<boolean> => {
    const other = await readOtherKeystore()
    if (other === undefined) return false
    const isEarlier = other.generation < KEYSTORE_GENERATION
    let currentKey: Optional<Uint8Array>
    const readCurrentKey = async (): Promise<Uint8Array> => {
        const key: Uint8Array = currentKey ?? (await readMasterKey())
        currentKey = key
        return key
    }
    const readOtherKey = async (): Promise<Uint8Array> => other.masterKey
    const [source, target] = isEarlier
        ? [keystoreStorage, other.storage]
        : [other.storage, keystoreStorage]
    const [readSourceKey, readTargetKey] = isEarlier
        ? [readCurrentKey, readOtherKey]
        : [readOtherKey, readCurrentKey]
    try {
        // A PIN that damage took is asked for again after the return, behind an owner check.
        const keepsAppSecrets =
            isEarlier &&
            target.getString(APP_PIN_KEY) === undefined &&
            notesOf(other.generation).getString(KEYSTORE_DAMAGED_NOTE) ===
                undefined
        const damagedIds = new Set<string>()
        const staysBehind = (key: string): boolean =>
            damagedIds.has(recordId(key)) ||
            recordId(key).startsWith(CLOUD_BACKUP_ID_PREFIX) ||
            (!keepsAppSecrets && isAppSecret(key))
        const keysToBring = (): string[] =>
            source
                .getAllKeys()
                .filter(
                    key =>
                        !staysBehind(key) &&
                        target.getString(key) === undefined,
                )
                .sort((a, b) => copyOrder(a) - copyOrder(b))
        // Listed again after each await: a wallet can be added meanwhile, and the
        // switch must come in the same turn as a list with nothing left on it.
        for (
            let [key] = keysToBring();
            key !== undefined;
            [key] = keysToBring()
        ) {
            const value = source.getString(key)
            if (value === undefined) return false
            if (key.startsWith(METADATA_PREFIX) || !value.startsWith('{')) {
                target.set(key, value)
            } else {
                const sourceKey = await readSourceKey()
                let material: string
                try {
                    material = await openData(subtle, sourceKey, value)
                } catch (error) {
                    // No use in either store, so it must not keep the older keys
                    // out of reach. A key that opens nothing is another matter.
                    if (!(await opensAnyRecord(source, sourceKey))) {
                        throw error
                    }
                    damagedIds.add(recordId(key))
                    logger.warn('Left a damaged keystore record behind', {
                        id: recordId(key),
                    })
                    continue
                }
                const targetKey = await readTargetKey()
                const resealed = await sealData(subtle, targetKey, material)
                const reopened = await openData(subtle, targetKey, resealed)
                if (reopened !== material) return false
                target.set(key, resealed)
            }
            if (target.getString(key) === undefined) return false
        }
        if (!isEarlier) {
            notesOf(other.generation).remove(LEFT_BEHIND_NOTE)
            return true
        }
        for (
            let skipped = other.generation + 1;
            skipped < KEYSTORE_GENERATION;
            skipped += 1
        ) {
            notesOf(skipped).set(LEFT_BEHIND_NOTE, 'true')
        }
        // Set when an earlier return skipped this store; its keys are all across now.
        notesOf(KEYSTORE_GENERATION).remove(LEFT_BEHIND_NOTE)
        return selectKeystoreGeneration(other.generation)
    } finally {
        wipeBytes(other.masterKey)
        wipeBytes(currentKey)
    }
}

// Faults that mean a copy won't come back; `locked`, `unavailable` and
// `unknown` can clear, so they never lead to a delete. A `missing` copy next to
// one of them is fine, but missing alone is no unreadable key at all.
const BROKEN_MASTER_KEY_FAULTS: ReadonlySet<MasterKeyFault> = new Set([
    'undecryptable',
    'corrupt',
])

// No faults at all says nothing about the key, so it is not gone.
const isMasterKeyGone = (copyFaults: readonly MasterKeyFault[]): boolean =>
    copyFaults.length > 0 &&
    copyFaults.every(
        fault => fault === 'missing' || BROKEN_MASTER_KEY_FAULTS.has(fault),
    )

/**
 * Deletes the device secrets when nothing else is sealed and no copy of the
 * master key will ever open them. The app makes a new one later. Returns
 * whether it deleted.
 */
export const removeUnreadableDeviceSecrets = (
    copyFaults: readonly MasterKeyFault[],
): boolean => {
    if (!isMasterKeyGone(copyFaults) || !isOnlyDeviceSecretSealed()) {
        return false
    }
    // Material last: only an `m/` record brings the next launch back here.
    for (const bucket of [METADATA_PREFIX, MATERIAL_PREFIX]) {
        for (const key of keystoreStorage.getAllKeys()) {
            if (key.startsWith(bucket + DEVICE_SECRET_PREFIX)) {
                keystoreStorage.remove(key)
            }
        }
    }
    return true
}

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
    if (
        !isMasterKeyGone(copyFaults) ||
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
 * Whether the keystore was damaged and came back without all of `id`. It may
 * never have been there: nothing outside the file says so. Both halves count: a
 * secret isn't listed without metadata that names it. Stays true until
 * {@link forgetKeystoreDamage}.
 */
export const mayHaveLostKeyMaterial = (id: string): boolean =>
    peraMigrationNoteStore().getString(KEYSTORE_DAMAGED_NOTE) !== undefined &&
    !(hasKeyMaterial(id) && readPersistedKeys().keys.some(key => key.id === id))

/**
 * Whether the keystore was damaged and the sealed half of `id` came back in a
 * state that no longer opens. Throws when the master key can't be read.
 */
export const isKeyMaterialDamaged = async (id: string): Promise<boolean> => {
    const sealed = keystoreStorage.getString(MATERIAL_PREFIX + id)
    if (
        sealed === undefined ||
        peraMigrationNoteStore().getString(KEYSTORE_DAMAGED_NOTE) === undefined
    ) {
        return false
    }
    const masterKey = await readMasterKey()
    try {
        await openData(subtle, masterKey, sealed)
        return false
    } catch {
        return true
    } finally {
        masterKey.fill(0)
    }
}

export { isKeystoreFileUnopened } from './keystoreFiles'

export const forgetKeystoreDamage = (): void => {
    peraMigrationNoteStore().remove(KEYSTORE_DAMAGED_NOTE)
    forgetKeystoreFileDamage(nameInGeneration(KEYSTORE_MMKV_ID))
}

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
 * Drops the bytes that removed records leave in the keystore's file and in the
 * note store's. Never throws: the records themselves are already gone.
 */
export const compactKeystoreStorage = (): void => {
    for (const store of [keystoreStorage, peraMigrationNoteStore()]) {
        try {
            overwriteFreedSpace(store)
        } catch (error) {
            logger.warn('Keystore storage could not be compacted', { error })
        }
    }
}

/**
 * Empties the keystore's MMKV instance, and those of every store opened beside
 * it, and deletes every copy of their master keys, so nothing sealed
 * before a wipe can be opened after it. The engine's own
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
    for (
        let generation = 1;
        generation <= latestKeystoreGeneration();
        generation += 1
    ) {
        if (generation === KEYSTORE_GENERATION) continue
        // Without `needsCopy`: what a wipe deletes needs no copy first.
        const other = openKeystoreFile(
            nameInGeneration(KEYSTORE_MMKV_ID, generation),
            { mode: 'multi-process' },
        )
        other.clearAll()
        other.trim()
        if (other.getAllKeys().length > 0) {
            throw new Error('Records of another keystore remain after a wipe')
        }
        // Its snapshot holds sealed copies of the same records.
        const notes = notesOf(generation)
        notes.clearAll()
        notes.trim()
    }
    try {
        await destroyMasterKey({ everyGeneration: true })
    } catch (error) {
        logger.warn('Keystore master key outlived the wipe', { error })
    }
    discardPreservedKeystoreFiles([
        ...namesInEveryKeystore(KEYSTORE_MMKV_ID),
        ...namesInEveryKeystore(PERA_MIGRATIONS_MMKV_ID),
        ...KEYSTORE_POINTER_MMKV_IDS,
    ])
    forgetKeystoreDamage()
    // A write that landed during the await is sealed by the destroyed key.
    if (keystoreStorage.getAllKeys().length > 0) clearKeystoreStorage()
}
