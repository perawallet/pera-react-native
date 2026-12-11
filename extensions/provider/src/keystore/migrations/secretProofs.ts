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

import { base64 } from '@scure/base'
import {
    MATERIAL_PREFIX,
    decode,
    openData,
    type KeychainStorage,
} from '@algorandfoundation/react-native-keystore'
import {
    readAbsent,
    readFailed,
    readValue,
    type DeleteAuthorization,
    type Optional,
    type ReadResult,
    type SecretKind,
    type SecretProof,
} from '@perawallet/wallet-core-shared'
import type { PeraMigrationContext } from './types'
import {
    canonicalMaterial,
    liftSecrets,
    wipeSecrets,
    type Canary13Record,
    type LiftedMaterial,
} from './canary13'
import { wipeBytes } from './sealing'
import { secretKindOf } from './recordKinds'

export type ProofContext = Pick<PeraMigrationContext, 'storage' | 'subtle'>

export type AuthorizedRemoval = {
    removeAuthorized(authorization: DeleteAuthorization, key: string): void
}

type Opened = { record: Canary13Record; lifted: LiftedMaterial[] }

const readStored = (
    storage: KeychainStorage,
    key: string,
): ReadResult<string> => {
    try {
        const value = storage.getString(key)
        return value === undefined ? readAbsent() : readValue(value)
    } catch {
        return readFailed('unavailable')
    }
}

/** Opens `m/<id>`. Every returned buffer is the caller's to zero. */
export const openSealedMaterial = async (
    { storage, subtle }: ProofContext,
    masterKey: Uint8Array,
    id: string,
): Promise<ReadResult<Uint8Array>> => {
    const sealed = readStored(storage, MATERIAL_PREFIX + id)
    if (sealed.status !== 'read') return sealed

    try {
        return readValue(
            base64.decode(await openData(subtle, masterKey, sealed.value)),
        )
    } catch {
        return readFailed('undecryptable')
    }
}

/** The flat record's own `privateKey ?? seed`. */
export const openFlatOwnMaterial = async (
    { storage, subtle }: ProofContext,
    masterKey: Uint8Array,
    storageKey: string,
): Promise<ReadResult<Uint8Array>> => {
    const sealed = readStored(storage, storageKey)
    if (sealed.status !== 'read') return sealed

    let record: Optional<Canary13Record>
    try {
        record = decode(
            await openData(subtle, masterKey, sealed.value),
        ) as Canary13Record
        const own = record.privateKey ?? record.seed
        return own instanceof Uint8Array
            ? readValue(Uint8Array.from(own))
            : readAbsent()
    } catch {
        return readFailed('corrupt')
    } finally {
        wipeSecrets(record)
    }
}

const openRecord =
    (
        { subtle }: ProofContext,
        masterKey: Uint8Array,
        sealed: string,
        scopeId: string,
    ) =>
    async (): Promise<Opened> => {
        const record = decode(
            await openData(subtle, masterKey, sealed),
        ) as Canary13Record
        const lifted: LiftedMaterial[] = []
        liftSecrets(record, record.id ?? scopeId, lifted)
        return { record, lifted }
    }

const decodeNow = (stored: string, scopeId: string): Opened => {
    const record = decode(stored) as Canary13Record
    const lifted: LiftedMaterial[] = []
    liftSecrets(record, record.id ?? scopeId, lifted)
    return { record, lifted }
}

const decodePlaintext =
    (stored: string, scopeId: string) => async (): Promise<Opened> =>
        decodeNow(stored, scopeId)

// The record is decoded again on every call, so no plaintext copy outlives the
// gate's use of it and each thunk hands back a buffer of its own.
const entrySource =
    (
        reopen: () => Promise<Opened>,
        index: number,
        canonicalType: Optional<string>,
    ) =>
    async (): Promise<ReadResult<Uint8Array>> => {
        let opened: Optional<Opened>
        try {
            opened = await reopen()
            const entry = opened.lifted.at(index)
            if (entry === undefined) return readFailed('corrupt')
            return readValue(
                canonicalType === undefined
                    ? Uint8Array.from(entry.bytes)
                    : canonicalMaterial(canonicalType, entry.bytes),
            )
        } catch {
            return readFailed('undecryptable')
        } finally {
            wipeSecrets(opened?.record)
        }
    }

const canonicalOf =
    (
        read: () => Promise<ReadResult<Uint8Array>>,
        canonicalType: Optional<string>,
    ) =>
    async (): Promise<ReadResult<Uint8Array>> => {
        const result = await read()
        if (result.status !== 'read' || canonicalType === undefined) {
            return result
        }
        try {
            return readValue(canonicalMaterial(canonicalType, result.value))
        } finally {
            wipeBytes(result.value)
        }
    }

/**
 * One proof per secret in a sealed flat record. Own material is compared with
 * `m/<storageKey>` in one canonical encoding; a nested secret with its
 * owner's `m/`, or with the owner's flat record while that is not adopted yet.
 */
export const flatRecordProofs = async (
    context: ProofContext,
    masterKey: Uint8Array,
    storageKey: string,
    sealed: string,
): Promise<ReadResult<readonly SecretProof[]>> => {
    const reopen = openRecord(context, masterKey, sealed, storageKey)
    let opened: Optional<Opened>
    try {
        opened = await reopen()
    } catch {
        return readFailed('undecryptable')
    }

    try {
        const { record, lifted } = opened
        if (lifted.length === 0) return readValue([])

        const own = record.privateKey ?? record.seed
        const type = String(record.type)
        const kind = secretKindOf(record)

        return readValue(
            lifted.map((entry, index): SecretProof => {
                if (entry.bytes === own) {
                    return {
                        kind,
                        source: entrySource(reopen, index, type),
                        replacement: canonicalOf(
                            () =>
                                openSealedMaterial(
                                    context,
                                    masterKey,
                                    storageKey,
                                ),
                            type,
                        ),
                    }
                }
                const owner = entry.id
                return {
                    kind: 'seed',
                    source: entrySource(reopen, index, undefined),
                    replacement: async () => {
                        const sealedOwner = await openSealedMaterial(
                            context,
                            masterKey,
                            owner,
                        )
                        return sealedOwner.status === 'absent' &&
                            owner !== storageKey
                            ? openFlatOwnMaterial(context, masterKey, owner)
                            : sealedOwner
                    },
                }
            }),
        )
    } finally {
        wipeSecrets(opened.record)
    }
}

/**
 * The proof for deleting `m/<id>`: the held sealed value against the flat
 * `<id>` record's own material, in one canonical encoding.
 */
export const materialProofs = async (
    context: ProofContext,
    masterKey: Uint8Array,
    id: string,
    sealed: string,
): Promise<ReadResult<readonly SecretProof[]>> => {
    let type = ''
    let kind: SecretKind = 'signing-key'

    const flat = readStored(context.storage, id)
    if (flat.status === 'read') {
        let record: Optional<Canary13Record>
        try {
            record = decode(
                await openData(context.subtle, masterKey, flat.value),
            ) as Canary13Record
            type = String(record.type)
            kind = secretKindOf(record)
        } catch {
            // allow-swallow: the replacement read below reports it
        } finally {
            wipeSecrets(record)
        }
    }

    return readValue([
        {
            kind,
            source: async () => {
                let bytes: Optional<Uint8Array>
                try {
                    bytes = base64.decode(
                        await openData(context.subtle, masterKey, sealed),
                    )
                    return readValue(canonicalMaterial(type, bytes))
                } catch {
                    return readFailed('undecryptable')
                } finally {
                    wipeBytes(bytes)
                }
            },
            replacement: canonicalOf(
                () => openFlatOwnMaterial(context, masterKey, id),
                type,
            ),
        },
    ])
}

const droppedIndices = (
    id: string,
    stored: string,
    next: string,
): ReadResult<number[]> => {
    let before: Optional<Opened>
    let after: Optional<Opened>
    try {
        before = decodeNow(stored, id)
    } catch {
        return readFailed('corrupt')
    }

    try {
        if (next !== '') {
            try {
                after = decodeNow(next, id)
            } catch {
                // allow-swallow: an undecodable replacement keeps no secret, so every lifted secret counts as dropped and the change is held
                after = undefined
            }
        }
        const kept = after?.lifted ?? []
        return readValue(
            before.lifted.flatMap((entry, index) =>
                kept.some(
                    other =>
                        other.id === entry.id &&
                        other.bytes.length === entry.bytes.length &&
                        other.bytes.every(
                            (byte, position) => byte === entry.bytes[position],
                        ),
                )
                    ? []
                    : [index],
            ),
        )
    } finally {
        wipeSecrets(before.record)
        wipeSecrets(after?.record)
    }
}

/** Whether rewriting `stored` as `next` (`''` for a removal) drops a secret `stored` carries. */
export const dropsPlaintextSecret = (
    id: string,
    stored: string,
    next: string,
): boolean => {
    const dropped = droppedIndices(id, stored, next)
    return dropped.status === 'read' && dropped.value.length > 0
}

/**
 * Proves each secret a plaintext `k/` record carries and `next` drops
 * (`''` is a removal) against the `m/` bucket of the id that owns it.
 */
export const plaintextRecordProofs = async (
    context: ProofContext,
    masterKey: Uint8Array,
    id: string,
    stored: string,
    next: string,
): Promise<ReadResult<readonly SecretProof[]>> => {
    const dropped = droppedIndices(id, stored, next)
    if (dropped.status !== 'read') return dropped

    const reopen = decodePlaintext(stored, id)
    let opened: Optional<Opened>
    try {
        opened = await reopen()
    } catch {
        return readFailed('corrupt')
    }

    try {
        const { record, lifted } = opened
        const own = record.privateKey ?? record.seed
        const type = String(record.type)
        const kind = secretKindOf(record)

        return readValue(
            dropped.value.flatMap((index): SecretProof[] => {
                const entry = lifted.at(index)
                if (entry === undefined) return []
                const canonicalType = entry.bytes === own ? type : undefined
                return [
                    {
                        kind,
                        source: entrySource(reopen, index, canonicalType),
                        replacement: canonicalOf(
                            () =>
                                openSealedMaterial(
                                    context,
                                    masterKey,
                                    entry.id,
                                ),
                            canonicalType,
                        ),
                    },
                ]
            }),
        )
    } finally {
        wipeSecrets(opened.record)
    }
}

/**
 * Deletes `key` now, on the strength of a `deleteVerified` authorization.
 * Through a supervised storage it also clears any hold on the key.
 */
export const removeAuthorized = (
    authorization: DeleteAuthorization,
    storage: KeychainStorage,
    key: string,
): void => {
    const supervised = (storage as Partial<AuthorizedRemoval>).removeAuthorized
    if (typeof supervised === 'function') {
        supervised.call(storage, authorization, key)
        return
    }
    storage.remove(key)
}
