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

import { createHmac, subtle } from 'crypto'
import { argon2idDerive, zeroBytes } from '@perawallet/wallet-core-kms'
import {
    decodeFromBase64,
    encodeToBase64,
    type Nullable,
} from '@perawallet/wallet-core-shared'

/** AES-256-GCM. Both fields are base64; `content` carries the 16-byte tag at its end. */
export type SealedKey = { iv: string; content: string }

/** `memoryCost` is in MiB. Stored per slot, so the cost can be raised and re-wrapped on unlock. */
export type KdfParams = {
    kind: 'argon2id'
    timeCost: number
    memoryCost: number
    parallelism: number
}

export const PIN_KDF_PARAMS: KdfParams = {
    kind: 'argon2id',
    timeCost: 3,
    memoryCost: 64,
    parallelism: 1,
}

const KEY_LENGTH = 32
const IV_LENGTH = 12
const ATTEMPT_KEY_LABEL = 'pera/pin/attempts/v1'

const encoder = new TextEncoder()

const importAesKey = (wrappingKey: Uint8Array): Promise<CryptoKey> => {
    if (wrappingKey.length !== KEY_LENGTH) {
        throw new Error(`wrapping key must be ${KEY_LENGTH} bytes`)
    }
    return subtle.importKey('raw', wrappingKey, { name: 'AES-GCM' }, false, [
        'encrypt',
        'decrypt',
    ])
}

// The copy is the key handed out; the Buffer it came from is zeroed, or the
// key bytes would outlive every `zeroBytes` the caller runs.
const hmacSha256 = (key: Uint8Array, data: Uint8Array): Uint8Array => {
    const digest = createHmac('sha256', key).update(data).digest()
    try {
        return new Uint8Array(digest)
    } finally {
        zeroBytes(digest)
    }
}

export const sealKey = async (
    wrappingKey: Uint8Array,
    key: Uint8Array,
): Promise<SealedKey> => {
    const cryptoKey = await importAesKey(wrappingKey)
    const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH))
    const content = new Uint8Array(
        await subtle.encrypt({ name: 'AES-GCM', iv }, cryptoKey, key),
    )
    return { iv: encodeToBase64(iv), content: encodeToBase64(content) }
}

/** `null` for a wrong wrapping key or an altered payload: the GCM tag cannot tell them apart. */
export const openKey = async (
    wrappingKey: Uint8Array,
    sealed: SealedKey,
): Promise<Nullable<Uint8Array>> => {
    const cryptoKey = await importAesKey(wrappingKey)
    try {
        return new Uint8Array(
            await subtle.decrypt(
                { name: 'AES-GCM', iv: decodeFromBase64(sealed.iv) },
                cryptoKey,
                decodeFromBase64(sealed.content),
            ),
        )
    } catch {
        return null
    }
}

/**
 * HMAC-SHA256 keyed by the hardware secret over Argon2id(PIN): a copied slot
 * file cannot be brute-forced off the device, because every guess needs the
 * secret that never leaves it.
 */
export const deriveSlotKey = async (
    hardwareSecret: Uint8Array,
    pin: string,
    salt: Uint8Array,
    params: KdfParams,
): Promise<Uint8Array> => {
    const pinBytes = encoder.encode(pin)
    let stretched: Nullable<Uint8Array> = null
    try {
        stretched = await argon2idDerive(pinBytes, salt, {
            timeCost: params.timeCost,
            memoryCost: params.memoryCost,
            parallelism: params.parallelism,
            outputLength: KEY_LENGTH,
        })
        return hmacSha256(hardwareSecret, stretched)
    } finally {
        zeroBytes(pinBytes, stretched)
    }
}

export const deriveAttemptKey = async (
    hardwareSecret: Uint8Array,
): Promise<Uint8Array> =>
    hmacSha256(hardwareSecret, encoder.encode(ATTEMPT_KEY_LABEL))

/** Keyed by the hardware secret, so a biometric slot opens on this device only. */
export const deriveBiometricKey = async (
    hardwareSecret: Uint8Array,
    token: Uint8Array,
): Promise<Uint8Array> => hmacSha256(hardwareSecret, token)
