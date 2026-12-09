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

import { sha256 } from '@noble/hashes/sha2.js'
import { ml_dsa87 } from '@noble/post-quantum/ml-dsa.js'
import { fromBase64Url, toBase64, toBase64Url } from './base64'
import type { PqeAttestation, PqeCreationOptions, PqePasskey } from './models'

const COSE_ALG_MLDSA87 = -50
const COSE_KTY_AKP = 7
const FLAG_USER_PRESENT = 0x01
const FLAG_USER_VERIFIED = 0x04
const FLAG_ATTESTED_DATA = 0x40

/** What a software ML-DSA passkey needs to be rebuilt: the seed is the only secret. */
export type MlDsaPasskeySecret = {
    /** 32 bytes; ML-DSA-87 keys derive from it deterministically. */
    seed: Uint8Array
    rpId: string
    /** The RP's `user.id`, base64url. */
    userHandle: string
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)

const concat = (...parts: Uint8Array[]): Uint8Array => {
    const out = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
    let offset = 0
    for (const part of parts) {
        out.set(part, offset)
        offset += part.length
    }
    return out
}

// The few CBOR shapes an attestation needs: small ints, byte and text strings, maps.
const cborHead = (major: number, length: number): Uint8Array => {
    if (length < 24) return Uint8Array.of((major << 5) | length)
    if (length < 256) return Uint8Array.of((major << 5) | 24, length)
    if (length < 65_536) {
        return Uint8Array.of((major << 5) | 25, length >> 8, length & 0xff)
    }
    return Uint8Array.of(
        (major << 5) | 26,
        (length >>> 24) & 0xff,
        (length >> 16) & 0xff,
        (length >> 8) & 0xff,
        length & 0xff,
    )
}
const cborInt = (n: number): Uint8Array =>
    n >= 0 ? cborHead(0, n) : cborHead(1, -1 - n)
const cborBytes = (bytes: Uint8Array): Uint8Array =>
    concat(cborHead(2, bytes.length), bytes)
const cborTextString = (text: string): Uint8Array => {
    const bytes = utf8(text)
    return concat(cborHead(3, bytes.length), bytes)
}
const cborMap = (entries: [Uint8Array, Uint8Array][]): Uint8Array =>
    concat(cborHead(5, entries.length), ...entries.flat())

const clientData = (
    type: 'webauthn.create' | 'webauthn.get',
    challenge: Uint8Array,
    origin: string,
): Uint8Array =>
    utf8(
        JSON.stringify({
            type,
            challenge: toBase64Url(challenge),
            origin,
            crossOrigin: false,
        }),
    )

/**
 * A software ML-DSA-87 passkey. It claims user verification on every
 * assertion, so the host must verify the user before asking for one.
 */
export const mlDsaPasskey = ({
    seed,
    rpId,
    userHandle,
}: MlDsaPasskeySecret): PqePasskey & { credentialId: Uint8Array } => {
    const { publicKey, secretKey } = ml_dsa87.keygen(seed)
    const credentialId = sha256(publicKey)
    const rpIdHash = sha256(utf8(rpId))
    return {
        publicKey,
        credentialId,
        assert: async ({ challenge, origin }) => {
            const authenticatorData = concat(
                rpIdHash,
                Uint8Array.of(
                    FLAG_USER_PRESENT | FLAG_USER_VERIFIED,
                    0,
                    0,
                    0,
                    0,
                ),
            )
            const clientDataJSON = clientData('webauthn.get', challenge, origin)
            const signature = ml_dsa87.sign(
                concat(authenticatorData, sha256(clientDataJSON)),
                secretKey,
            )
            return {
                credentialId: toBase64Url(credentialId),
                authenticatorData: toBase64(authenticatorData),
                clientDataJSON: toBase64(clientDataJSON),
                signature: toBase64(signature),
                userHandle: toBase64(fromBase64Url(userHandle)),
            }
        },
    }
}

/** Answers a registration challenge with a new ML-DSA-87 passkey made from `seed`. */
export const registerMlDsaPasskey = ({
    seed,
    creationOptions,
    origin,
}: {
    seed: Uint8Array
    creationOptions: PqeCreationOptions
    origin: string
}): {
    secret: MlDsaPasskeySecret
    passkey: PqePasskey
    attestation: PqeAttestation
} => {
    if (
        !creationOptions.pubKeyCredParams.some(
            param => param.alg === COSE_ALG_MLDSA87,
        )
    ) {
        throw new Error('The workspace does not accept ML-DSA-87 passkeys')
    }
    const secret: MlDsaPasskeySecret = {
        seed,
        rpId: creationOptions.rp.id ?? new URL(origin).hostname,
        userHandle: creationOptions.user.id,
    }
    const passkey = mlDsaPasskey(secret)
    const coseKey = cborMap([
        [cborInt(1), cborInt(COSE_KTY_AKP)],
        [cborInt(3), cborInt(COSE_ALG_MLDSA87)],
        [cborInt(-1), cborBytes(passkey.publicKey)],
    ])
    const authData = concat(
        sha256(utf8(secret.rpId)),
        Uint8Array.of(
            FLAG_USER_PRESENT | FLAG_USER_VERIFIED | FLAG_ATTESTED_DATA,
            0,
            0,
            0,
            0,
        ),
        new Uint8Array(16),
        Uint8Array.of(
            passkey.credentialId.length >> 8,
            passkey.credentialId.length & 0xff,
        ),
        passkey.credentialId,
        coseKey,
    )
    const attestationObject = cborMap([
        [cborTextString('fmt'), cborTextString('none')],
        [cborTextString('attStmt'), cborMap([])],
        [cborTextString('authData'), cborBytes(authData)],
    ])
    return {
        secret,
        passkey,
        attestation: {
            credentialId: toBase64Url(passkey.credentialId),
            attestationObject: toBase64(attestationObject),
            clientDataJSON: toBase64(
                clientData(
                    'webauthn.create',
                    fromBase64Url(creationOptions.challenge),
                    origin,
                ),
            ),
            transports: ['internal'],
        },
    }
}
