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

import { base64, base64url } from '@scure/base'
import type { KeyData } from '@algorandfoundation/keystore-core'

/**
 * Stand-ins for the three keystore primitives whose real modules cannot be
 * imported off device.
 *
 * `MATERIAL_PREFIX`, `METADATA_PREFIX`, `serializeKey` and
 * `MasterKeyNotFoundError` are re-exported from the package's real dist in each
 * spec's `vi.mock` factory instead, because their modules only depend on
 * `@scure/base` and `keystore-core`. `crypto.js` and `state.js` pull in
 * `react-native-keychain`, `react-native-quick-crypto` and `react-native-mmkv`;
 * the vitest config stubs those so the real ones load too, and
 * `preflightGate.spec.ts` uses them. Specs here keep these stand-ins.
 *
 * They re-implement the on-disk formats read out of that dist over the same
 * AES-256-GCM primitives, so they pin behaviour and the metadata/material
 * split; they cannot prove byte compatibility with upstream, which is what
 * on-device verification is for.
 */

const IV_LENGTH = 12
const GCM_TAG_LENGTH = 16

const importAesKey = (subtle: SubtleCrypto, key: Uint8Array) =>
    subtle.importKey('raw', key as BufferSource, { name: 'AES-GCM' }, false, [
        'encrypt',
        'decrypt',
    ])

/** `sealData`: `{iv, content}` JSON, GCM tag inside `content`. */
export const sealData = async (
    subtle: SubtleCrypto,
    key: Uint8Array,
    data: string,
): Promise<string> => {
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    const ciphertext = new Uint8Array(
        await subtle.encrypt(
            { name: 'AES-GCM', iv: iv as BufferSource },
            await importAesKey(subtle, key),
            new TextEncoder().encode(data) as BufferSource,
        ),
    )
    return JSON.stringify({
        iv: base64.encode(iv),
        content: base64.encode(ciphertext),
    })
}

/** `openData`, including its legacy `{iv, tag, content}` branch. */
export const openData = async (
    subtle: SubtleCrypto,
    key: Uint8Array,
    payload: string,
): Promise<string> => {
    const { iv, tag, content } = JSON.parse(payload) as {
        iv: string
        tag?: string
        content: string
    }
    const body = base64.decode(content)
    const ciphertext =
        typeof tag === 'string'
            ? new Uint8Array([...body, ...base64.decode(tag)])
            : body

    return new TextDecoder().decode(
        await subtle.decrypt(
            { name: 'AES-GCM', iv: base64.decode(iv) as BufferSource },
            await importAesKey(subtle, key),
            ciphertext as BufferSource,
        ),
    )
}

/**
 * Every record `decode` has handed out since the last {@link resetDecoded}.
 *
 * The arrays inside these are the very ones a revision lifts and seals, so this
 * is the only handle a test has on whether decrypted material was zeroed once
 * the revision was done with it.
 */
export const decodedRecords: KeyData[] = []

export const resetDecoded = (): void => {
    decodedRecords.length = 0
}

/** `decode`, which accepts both the `{ $u8 }` format and canary.13's. */
export const decode = (data: string): KeyData => {
    const record = decodeRecord(data)
    decodedRecords.push(record)
    return record
}

const decodeRecord = (data: string): KeyData => {
    if (data.startsWith('{')) {
        return JSON.parse(data, (_key, value) =>
            value && typeof value === 'object' && typeof value.$u8 === 'string'
                ? base64.decode(value.$u8)
                : value,
        ) as KeyData
    }
    return JSON.parse(
        new TextDecoder().decode(base64url.decode(data)),
        (key, value) =>
            (key.endsWith('Key') ||
                key === 'privateKey' ||
                key === 'publicKey' ||
                key === 'seed' ||
                key === 'key') &&
            Array.isArray(value)
                ? new Uint8Array(value as number[])
                : value,
    ) as KeyData
}

/**
 * An HD root as canary.13's `importKey` wrote it (`store.js:467-483`). The
 * layout migration left this flat record in place as the credential providers'
 * shadow of its `k/` + `m/` pair.
 */
export const canary13HdRoot = ({
    id,
    privateKey,
    type = 'hd-root-key',
    metadata = { name: 'Imported Root Key' },
}: {
    id: string
    privateKey: Uint8Array
    type?: string
    metadata?: Record<string, unknown>
}): Record<string, unknown> => ({
    id,
    type,
    algorithm: 'raw',
    format: 'raw',
    extractable: true,
    keyUsages: ['deriveKey', 'deriveBits'],
    privateKey,
    metadata,
})

/**
 * The record canary.13's `deriveFromSeed` actually wrote: no material of its
 * own, the parent's private key nested under `metadata.rootKey`.
 * See `react-native-keystore@1.0.0-canary.13/dist/store.js:282-303`.
 */
export const canary13DerivedChild = ({
    id,
    parentKeyId,
    rootPrivateKey,
    publicKey = new Uint8Array(32).fill(1),
}: {
    id: string
    parentKeyId: string
    rootPrivateKey: Uint8Array
    publicKey?: Uint8Array
}): KeyData =>
    ({
        id,
        type: 'hd-derived-ed25519',
        algorithm: 'EdDSA',
        extractable: false,
        publicKey,
        metadata: {
            derivationPath: "m/44'/283'/0'/0/0",
            parentKeyId,
            context: 0,
            account: 0,
            keyIndex: 0,
            // `deriveFromSeed`'s non-P256 branch spreads the fetched root
            // record verbatim (`store.js:294`); a real one carries the full
            // `importKey` "hd-root-key" shape (`store.js:467-483`), not a
            // trimmed-down subset.
            rootKey: canary13HdRoot({
                id: parentKeyId,
                privateKey: rootPrivateKey,
            }),
        },
    }) as unknown as KeyData

/**
 * Writes a record the way canary.13 did: the whole `KeyData` sealed under its
 * bare id, byte fields as number arrays, GCM tag in its own field.
 */
export const sealCanary13Record = async (
    subtle: SubtleCrypto,
    key: Uint8Array,
    record: Record<string, unknown>,
): Promise<string> => {
    const json = JSON.stringify(record, (_k, value) =>
        value instanceof Uint8Array ? Array.from(value) : value,
    )
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    const sealed = new Uint8Array(
        await subtle.encrypt(
            { name: 'AES-GCM', iv: iv as BufferSource },
            await importAesKey(subtle, key),
            new TextEncoder().encode(
                base64url.encode(new TextEncoder().encode(json)),
            ) as BufferSource,
        ),
    )
    return JSON.stringify({
        iv: base64.encode(iv),
        content: base64.encode(sealed.slice(0, -GCM_TAG_LENGTH)),
        tag: base64.encode(sealed.slice(-GCM_TAG_LENGTH)),
    })
}

const ED25519_PKCS8_PREFIX = new Uint8Array([
    0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70,
    0x04, 0x22, 0x04, 0x20,
])

/**
 * The Ed25519 key a seed derives, through WebCrypto, with canary.13's raw
 * libsodium secret key (seed || public key) that `createAlgo25Key` stored.
 */
export const ed25519FromSeed = async (
    subtle: SubtleCrypto,
    seed: Uint8Array,
): Promise<{ publicKey: Uint8Array; libsodiumSecretKey: Uint8Array }> => {
    const pkcs8 = new Uint8Array([...ED25519_PKCS8_PREFIX, ...seed])
    const key = await subtle.importKey(
        'pkcs8',
        pkcs8 as BufferSource,
        { name: 'Ed25519' },
        true,
        ['sign'],
    )
    const jwk = await subtle.exportKey('jwk', key)
    // `@scure/base`'s base64url requires the padding a JWK omits.
    const publicKey = base64url.decode(jwk.x!.padEnd(44, '='))

    return {
        publicKey,
        libsodiumSecretKey: new Uint8Array([...seed, ...publicKey]),
    }
}
