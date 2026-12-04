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
    MasterKeyNotFoundError,
    decode,
    openData,
    readMasterKey,
    storage as keystoreStorage,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import { base64 } from '@scure/base'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import {
    hasNestedMaterial,
    wipeSecrets,
    type Canary13Record,
} from './migrations/canary13'
import { createDeclinedRegister } from './migrations/declined'
import { isFlatCandidate } from './migrations/flatCandidate'
import { KEYSTORE_MIGRATION_MODULES } from './keystoreMigrationModules'
import {
    peraMigrationNoteStore,
    readKeystoreMigrationLedger,
} from './migrationsLedger'
import { subtle } from './subtle'

/** A record in the split `k/` + `m/` layout, the only one the engine lists. */
export type KeystoreRecordDiagnostic = {
    id: string
    type: Nullable<string>
    scheme: Nullable<string>
    parentKeyId: Nullable<string>
    isEntropy: boolean
    storage: Nullable<string>
    hasMaterial: boolean
    /** `null` when there is no material or the master key could not be read. */
    doesMaterialOpen: Nullable<boolean>
    /** Bytes of opened material: 16 or 32 for an entropy record. */
    materialLength: Nullable<number>
}

/** A record still at its bare id, which the engine never lists. */
export type FlatRecordDiagnostic = {
    storageKey: string
    /** `null` when the master key could not be read. */
    doesOpen: Nullable<boolean>
    type: Nullable<string>
    parentKeyId: Nullable<string>
    isEntropy: boolean
    hasOwnMaterial: boolean
    hasNestedMaterial: boolean
    hasSplitRecord: boolean
}

export type KeystoreStorageDiagnostics = {
    masterKey: string
    records: KeystoreRecordDiagnostic[]
    flatRecords: FlatRecordDiagnostic[]
    undecodableIds: string[]
}

export type KeystoreDiagnostics = KeystoreStorageDiagnostics & {
    ledger: Record<string, unknown>
    declined: Record<string, string[]>
}

type InspectDeps = {
    storage: Pick<KeychainStorage, 'getAllKeys' | 'getString'>
    subtle: SubtleCrypto
    masterKeyForRead: () => Promise<Uint8Array>
}

const stringOrNull = (value: unknown): Nullable<string> =>
    typeof value === 'string' ? value : null

const metadataOf = (record: Canary13Record): Record<string, unknown> =>
    (record.metadata ?? {}) as Record<string, unknown>

const readMasterKeyState = async (
    masterKeyForRead: InspectDeps['masterKeyForRead'],
): Promise<{ key: Optional<Uint8Array>; state: string }> => {
    try {
        return { key: await masterKeyForRead(), state: 'readable' }
    } catch (error) {
        if (error instanceof MasterKeyNotFoundError) {
            return { key: undefined, state: 'missing' }
        }
        const name = error instanceof Error ? error.name : 'unknown'
        return { key: undefined, state: `unreadable (${name})` }
    }
}

/**
 * Describes every keystore record without returning key material: ids, types,
 * flags, and whether each sealed payload opens under the current master key.
 * Read-only.
 */
export const inspectKeystoreStorage = async ({
    storage,
    subtle: crypto,
    masterKeyForRead,
}: InspectDeps): Promise<KeystoreStorageDiagnostics> => {
    const { key: masterKey, state } = await readMasterKeyState(masterKeyForRead)
    const records: KeystoreRecordDiagnostic[] = []
    const flatRecords: FlatRecordDiagnostic[] = []
    const undecodableIds: string[] = []

    const open = async (sealed: string): Promise<Optional<string>> => {
        if (!masterKey) return undefined
        try {
            return await openData(crypto, masterKey, sealed)
        } catch {
            return undefined
        }
    }

    try {
        for (const storageKey of storage.getAllKeys()) {
            if (storageKey.startsWith(METADATA_PREFIX)) {
                const id = storageKey.slice(METADATA_PREFIX.length)
                let record: Canary13Record
                try {
                    record = decode(
                        storage.getString(storageKey) ?? '',
                    ) as Canary13Record
                } catch {
                    undecodableIds.push(id)
                    continue
                }
                const meta = metadataOf(record)
                const sealed = storage.getString(MATERIAL_PREFIX + id)
                const opened =
                    sealed === undefined ? undefined : await open(sealed)
                let materialLength: Nullable<number> = null
                if (opened !== undefined) {
                    try {
                        const bytes = base64.decode(opened)
                        materialLength = bytes.length
                        bytes.fill(0)
                    } catch {
                        // Opened, but not this engine's base64 payload.
                    }
                }
                records.push({
                    id,
                    type: stringOrNull(record.type),
                    scheme: stringOrNull(meta.scheme),
                    parentKeyId: stringOrNull(meta.parentKeyId),
                    isEntropy: meta.entropyKey === true,
                    storage: stringOrNull(meta.storage),
                    hasMaterial: sealed !== undefined,
                    doesMaterialOpen:
                        sealed === undefined || !masterKey
                            ? null
                            : opened !== undefined,
                    materialLength,
                })
                continue
            }

            if (!isFlatCandidate(storageKey)) continue
            const sealed = storage.getString(storageKey)
            if (sealed === undefined) continue
            const opened = await open(sealed)
            let record: Optional<Canary13Record>
            try {
                record =
                    opened === undefined
                        ? undefined
                        : (decode(opened) as Canary13Record)
            } catch {
                // Another writer's record, such as an iOS passkey credential.
            }
            try {
                const meta = record ? metadataOf(record) : {}
                flatRecords.push({
                    storageKey,
                    doesOpen: masterKey ? opened !== undefined : null,
                    type: stringOrNull(record?.type),
                    parentKeyId: stringOrNull(meta.parentKeyId),
                    isEntropy: meta.entropyKey === true,
                    hasOwnMaterial:
                        (record?.privateKey ?? record?.seed) instanceof
                        Uint8Array,
                    hasNestedMaterial: record
                        ? hasNestedMaterial(record)
                        : false,
                    hasSplitRecord:
                        storage.getString(METADATA_PREFIX + storageKey) !==
                        undefined,
                })
            } finally {
                wipeSecrets(record)
            }
        }
    } finally {
        masterKey?.fill(0)
    }

    return { masterKey: state, records, flatRecords, undecodableIds }
}

/** {@link inspectKeystoreStorage} on the live keystore, with the migration ledger and the records each migration declined. */
export const collectKeystoreDiagnostics =
    async (): Promise<KeystoreDiagnostics> => {
        const declinedRegister = createDeclinedRegister(
            peraMigrationNoteStore(),
        )
        return {
            ...(await inspectKeystoreStorage({
                storage: keystoreStorage,
                subtle,
                masterKeyForRead: () => readMasterKey(),
            })),
            ledger: readKeystoreMigrationLedger(),
            declined: Object.fromEntries(
                KEYSTORE_MIGRATION_MODULES.map(({ id }) => [
                    id,
                    declinedRegister.read(id),
                ]),
            ),
        }
    }
