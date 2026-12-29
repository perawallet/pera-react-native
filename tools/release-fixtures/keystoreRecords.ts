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

import { createDecipheriv } from 'node:crypto'
import type { KeychainEntry, MmkvValue } from './drivers/contract.js'

const MASTER_KEY_SERVICE = 'app-secret'
const METADATA_PREFIX = 'k/'
const MATERIAL_PREFIX = 'm/'
const GCM_TAG_BYTES = 16

export class SealedRecordError extends Error {
    constructor(reason: string) {
        super(`sealed record: ${reason}`)
        this.name = 'SealedRecordError'
    }
}

export interface KeystoreRecord {
    id: string
    /** `split` is a `k/` + `m/` pair; `flat` is one sealed value holding the whole key. */
    layout: 'split' | 'flat'
    type?: string
    /** The key's own `metadata` field. */
    metadata: Record<string, unknown>
    secret?: Uint8Array
}

/** The Keychain password of `app-secret`, which is the hex of the AES-256 key sealing every record. */
export const masterKeyOf = (
    keychain: Record<string, KeychainEntry>,
): Uint8Array => {
    const entry = keychain[MASTER_KEY_SERVICE]
    if (entry === undefined) {
        throw new SealedRecordError(
            `no Keychain entry for ${MASTER_KEY_SERVICE}`,
        )
    }
    return Uint8Array.from(Buffer.from(entry.password, 'hex'))
}

interface SealedEnvelope {
    iv: string
    content: string
    tag?: string
}

const parseEnvelope = (sealed: string): SealedEnvelope | undefined => {
    let parsed: unknown
    try {
        parsed = JSON.parse(sealed)
    } catch {
        return undefined
    }
    if (parsed === null || typeof parsed !== 'object') return undefined
    const { iv, content, tag } = parsed as Record<string, unknown>
    if (typeof iv !== 'string' || typeof content !== 'string') return undefined
    if (tag !== undefined && typeof tag !== 'string') return undefined
    return { iv, content, tag }
}

/** Opens the `{ iv, content }` envelope (tag appended) or the legacy `{ iv, tag, content }` one. */
export const openSealed = (masterKey: Uint8Array, sealed: string): string => {
    const envelope = parseEnvelope(sealed)
    if (envelope === undefined) throw new SealedRecordError('not an envelope')
    const body = Buffer.from(envelope.content, 'base64')
    const tag =
        envelope.tag === undefined
            ? body.subarray(body.length - GCM_TAG_BYTES)
            : Buffer.from(envelope.tag, 'base64')
    const ciphertext =
        envelope.tag === undefined
            ? body.subarray(0, body.length - GCM_TAG_BYTES)
            : body
    try {
        const decipher = createDecipheriv(
            'aes-256-gcm',
            masterKey,
            Buffer.from(envelope.iv, 'base64'),
        )
        decipher.setAuthTag(tag)
        return Buffer.concat([
            decipher.update(ciphertext),
            decipher.final(),
        ]).toString('utf8')
    } catch {
        throw new SealedRecordError('does not open under the master key')
    }
}

// The native credential provider seals base64url of the record JSON; the
// keystore's own writer seals the JSON itself.
const keyDataText = (opened: string): string =>
    opened.startsWith('{')
        ? opened
        : Buffer.from(
              opened.replace(/-/g, '+').replace(/_/g, '/'),
              'base64',
          ).toString('utf8')

const reviveBytes = (_key: string, value: unknown): unknown => {
    if (
        value !== null &&
        typeof value === 'object' &&
        typeof (value as { $u8?: unknown }).$u8 === 'string'
    ) {
        return Uint8Array.from(
            Buffer.from((value as { $u8: string }).$u8, 'base64'),
        )
    }
    return value
}

const metadataOf = (key: Record<string, unknown>): Record<string, unknown> => {
    const metadata = key.metadata
    return metadata !== null && typeof metadata === 'object'
        ? (metadata as Record<string, unknown>)
        : {}
}

const asBytes = (value: unknown): Uint8Array | undefined => {
    if (value instanceof Uint8Array) return value
    if (Array.isArray(value)) return Uint8Array.from(value as number[])
    return undefined
}

/**
 * Every record in the keystore's MMKV instance: a `k/<id>` metadata entry with
 * its opened `m/<id>` secret, or any other value that is a sealed `KeyData`.
 */
export const readKeystoreRecords = (
    keystoreInstance: Record<string, MmkvValue>,
    masterKey: Uint8Array,
): KeystoreRecord[] => {
    const records: KeystoreRecord[] = []
    for (const [name, value] of Object.entries(keystoreInstance)) {
        if (typeof value !== 'string') continue
        if (name.startsWith(METADATA_PREFIX)) {
            const id = name.slice(METADATA_PREFIX.length)
            const key = JSON.parse(value, reviveBytes) as Record<
                string,
                unknown
            >
            const material = keystoreInstance[`${MATERIAL_PREFIX}${id}`]
            const record: KeystoreRecord = {
                id,
                layout: 'split',
                type: typeof key.type === 'string' ? key.type : undefined,
                metadata: metadataOf(key),
            }
            if (typeof material === 'string') {
                record.secret = Uint8Array.from(
                    Buffer.from(openSealed(masterKey, material), 'base64'),
                )
            }
            records.push(record)
        } else if (
            !name.startsWith(MATERIAL_PREFIX) &&
            parseEnvelope(value) !== undefined
        ) {
            const key = JSON.parse(
                keyDataText(openSealed(masterKey, value)),
                reviveBytes,
            ) as Record<string, unknown>
            records.push({
                id: typeof key.id === 'string' ? key.id : name,
                layout: 'flat',
                type: typeof key.type === 'string' ? key.type : undefined,
                metadata: metadataOf(key),
                secret: asBytes(key.privateKey),
            })
        }
    }
    return records
}

/** The records of a snapshot; none for a set that never wrote a key (a watch-only wallet). */
export const readSnapshotRecords = (snapshot: {
    mmkv: Record<string, Record<string, MmkvValue>>
    keychain: Record<string, KeychainEntry>
}): KeystoreRecord[] => {
    const instance = snapshot.mmkv.keystore
    // A boot opens the store before the master key exists, leaving it empty.
    if (instance === undefined || Object.keys(instance).length === 0) return []
    return readKeystoreRecords(instance, masterKeyOf(snapshot.keychain))
}
