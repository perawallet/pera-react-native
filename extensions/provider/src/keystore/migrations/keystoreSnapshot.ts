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
    MATERIAL_PREFIX,
    METADATA_PREFIX,
    decode,
    storage as defaultKeystoreStorage,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    discardSnapshot,
    migrationId,
    noteSnapshotLaunch,
    releaseSnapshotIfDue,
    restoreSnapshot,
    takeSnapshot,
    type MigrationSubject,
    type QuarantinableStorage,
    type ReadResult,
    type TakeSnapshotResult,
} from '@perawallet/wallet-core-shared'
import { peraMigrationNoteStore } from '../migrationsLedger'
import { isModuleDeferred } from './deferredRevisions'
import { KEYSTORE_MIGRATION_MODULES } from '../keystoreMigrationModules'
import { carriesSecretName, wipeSecrets } from './canary13'
import { isFlatCandidate } from './flatCandidate'
import { safeWarn } from './safeLog'

export const KEYSTORE_SNAPSHOT_KEY = 'com.perawallet.wallet/snapshots/keystore'

export type KeystoreSnapshotStores = {
    keystore: KeychainStorage
    /** Never the keystore's own instance; see `peraMigrationNoteStore`. `trim` is MMKV's compaction. */
    notes: KeychainStorage & { trim?: () => void }
}

// Minted on use: the mobile test mock of the shared package has no `migrationId`.
const keystoreSubject = (): MigrationSubject => ({
    mechanism: 'keystore',
    migrationId: migrationId('keystore-snapshot'),
})

const resolveStores = (
    stores: Partial<KeystoreSnapshotStores> = {},
): KeystoreSnapshotStores => ({
    keystore: stores.keystore ?? defaultKeystoreStorage,
    notes: stores.notes ?? peraMigrationNoteStore(),
})

const asStorage = (store: KeychainStorage): QuarantinableStorage => ({
    getItem: key => store.getString(key) ?? null, // allow-swallow: `getString` returns undefined only for an absent key; a failed read throws
    setItem: (key, value) => {
        store.set(key, value)
    },
    removeItem: key => {
        store.remove(key)
    },
})

const SEALED_FIELDS = new Set(['iv', 'content', 'tag'])

/** The shape `sealData` writes, legacy `tag` included. */
const isSealedPayload = (value: string): boolean => {
    try {
        const parsed: unknown = JSON.parse(value)
        if (
            typeof parsed !== 'object' ||
            parsed === null ||
            Array.isArray(parsed)
        ) {
            return false
        }
        const fields = Object.entries(parsed)
        return (
            fields.every(
                ([name, field]) =>
                    SEALED_FIELDS.has(name) && typeof field === 'string',
            ) &&
            typeof (parsed as Record<string, unknown>).iv === 'string' &&
            typeof (parsed as Record<string, unknown>).content === 'string'
        )
    } catch {
        // allow-swallow: unparseable text is not a sealed payload, so it is left out of the snapshot
        return false
    }
}

// A `k/` record that still carries a secret name is a plaintext key: it is
// left out, and a rewrite of it seals through `sealAndVerify` instead.
const isSecretFreeMetadata = (value: string): boolean => {
    let decoded: unknown
    try {
        decoded = decode(value)
        return !carriesSecretName(decoded)
    } catch {
        // allow-swallow: an undecodable record is left out of the snapshot, never copied
        return false
    } finally {
        // `decode` turns a plaintext key's fields into bytes.
        wipeSecrets(decoded)
    }
}

/** Whether a stored value is one the snapshot may hold: the filter of `keystoreSnapshotKeys`. */
const isSnapshotSafe = (key: string, value: string): boolean => {
    if (key.startsWith(MATERIAL_PREFIX)) return true
    if (key.startsWith(METADATA_PREFIX)) return isSecretFreeMetadata(value)
    return isFlatCandidate(key) && isSealedPayload(value)
}

/**
 * The keystore records safe to copy as stored: `m/` values, flat records that
 * are sealed, and `k/` records that decode with no secret field. Plaintext
 * flat records, undecodable `k/` records, the ledger and the layout stamp are
 * left out. Nothing is opened or re-serialised.
 */
export const keystoreSnapshotKeys = (keystore: KeychainStorage): string[] =>
    keystore.getAllKeys().filter(key => {
        const value = keystore.getString(key)
        return value !== undefined && isSnapshotSafe(key, value)
    })

/** Throws `SnapshotWriteError` when the copy is not on disk. */
export const takeKeystoreSnapshot = (
    stores?: Partial<KeystoreSnapshotStores>,
): TakeSnapshotResult => {
    const { keystore, notes } = resolveStores(stores)
    return takeSnapshot({
        subject: keystoreSubject(),
        notes: asStorage(notes),
        snapshotKey: KEYSTORE_SNAPSHOT_KEY,
        source: asStorage(keystore),
        keys: keystoreSnapshotKeys(keystore),
        now: Date.now(),
    })
}

/** Whether a copy is on disk; false means no keystore migration may write this launch. */
export const ensureKeystoreSnapshot = (
    stores?: Partial<KeystoreSnapshotStores>,
): boolean => {
    try {
        takeKeystoreSnapshot(stores)
        return true
    } catch {
        // allow-swallow: returns false, which defers the keystore migrations
        // No error text: it could quote a key.
        safeWarn(
            '[provider] keystore snapshot could not be taken; keystore migrations deferred',
        )
        return false
    }
}

/**
 * Puts the snapshot's bytes back. A restore does not rewind the migrations
 * ledger: pair it with `resetKeystoreMigrationModule` and a relaunch.
 */
export const restoreKeystoreSnapshot = (
    stores?: Partial<KeystoreSnapshotStores>,
): ReadResult<number> => {
    const { keystore, notes } = resolveStores(stores)
    return restoreSnapshot({
        subject: keystoreSubject(),
        notes: asStorage(notes),
        snapshotKey: KEYSTORE_SNAPSHOT_KEY,
        target: asStorage(keystore),
        now: Date.now(),
        // A record a migration left holding a plaintext key stays where it is:
        // saving it aside would put the key in the note store.
        canDisplace: isSnapshotSafe,
    })
}

/** Throws on a storage error, which fails the wipe so its marker stays and it retries. */
export const clearKeystoreSnapshots = (
    stores?: Partial<Pick<KeystoreSnapshotStores, 'notes'>>,
): void => {
    const { notes } = resolveStores(stores)
    discardSnapshot(asStorage(notes), KEYSTORE_SNAPSHOT_KEY)
    // MMKV keeps removed bytes until compaction.
    notes.trim?.()
}

/** Counts this launch and releases the snapshot once due. Never throws. */
export const maintainKeystoreSnapshot = (
    checks: { isHealthy: boolean },
    stores?: Partial<KeystoreSnapshotStores>,
): void => {
    try {
        const notes = asStorage(resolveStores(stores).notes)
        noteSnapshotLaunch(notes, KEYSTORE_SNAPSHOT_KEY)
        releaseSnapshotIfDue({
            subject: keystoreSubject(),
            notes,
            snapshotKey: KEYSTORE_SNAPSHOT_KEY,
            now: Date.now(),
            // A failed module rejects `keystore.ready`, so past it only a
            // deferral can leave a revision pending.
            isMigrationDone: () =>
                KEYSTORE_MIGRATION_MODULES.every(
                    ({ id }) => !isModuleDeferred(id),
                ),
            isHealthy: () => checks.isHealthy,
        })
    } catch {
        // allow-swallow: retention bookkeeping must not fail startup
    }
}
