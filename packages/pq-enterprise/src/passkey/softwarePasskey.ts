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
    assertCredential,
    b64urlToBytes,
    bytesToB64url,
    createCredential,
    deriveCredentialId,
    deserializeCreateOptions,
    type KeystoreSigner,
    type SerializedAssertionResponse,
    type SerializedAttestationResponse,
} from '@perawallet/wallet-core-passkeys/webauthn'
import type {
    PqeAssertion,
    PqeAttestation,
    PqeCreationOptions,
    PqePasskey,
} from '@perawallet/wallet-extension-pq-enterprise'
import { encodeToBase64 } from '@perawallet/wallet-core-shared'

const ECDSA_P256 = { name: 'ECDSA', namedCurve: 'P-256' } as const
const ES256 = { name: 'ECDSA', hash: 'SHA-256' } as const
const KEY_ID = 'pq-enterprise'

/** An opened passkey: the private key never leaves this object unsealed except as PKCS#8 for sealing. */
export type PqePasskeyKey = {
    privateKey: CryptoKey
    /** 64-byte X‖Y. */
    publicKeyXY: Uint8Array
    /** The RP's `user.id`, base64url. */
    userHandle: string
}

const b64urlToStd = (value: string): string =>
    encodeToBase64(b64urlToBytes(value))

const toCryptoBuffer = (bytes: Uint8Array): ArrayBuffer =>
    bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer

// The authenticator core only ever sees this one credential.
const singleKeySigner = (
    subtle: SubtleCrypto,
    resolveKey: () => PqePasskeyKey,
): KeystoreSigner => ({
    createP256Credential: async () => {
        const { publicKeyXY } = resolveKey()
        return { keyId: KEY_ID, publicKeyXY }
    },
    // WebCrypto ES256 hashes the payload itself and returns raw r‖s, which is what the core DER-encodes.
    signP256: async (_keyId, data) =>
        new Uint8Array(
            await subtle.sign(
                ES256,
                resolveKey().privateKey,
                toCryptoBuffer(data),
            ),
        ),
    recordP256Use: async () => {},
    listP256Credentials: async () => {
        const { publicKeyXY, userHandle } = resolveKey()
        return [
            {
                keyId: KEY_ID,
                credentialId: deriveCredentialId(publicKeyXY),
                publicKeyXY,
                userHandle,
            },
        ]
    },
})

export const generatePasskeyKey = async (
    subtle: SubtleCrypto,
    userHandle: string,
): Promise<{ key: PqePasskeyKey; pkcs8: Uint8Array }> => {
    const pair = (await subtle.generateKey(ECDSA_P256, true, [
        'sign',
        'verify',
    ])) as CryptoKeyPair
    const raw = new Uint8Array(await subtle.exportKey('raw', pair.publicKey))
    const pkcs8 = new Uint8Array(
        await subtle.exportKey('pkcs8', pair.privateKey),
    )
    return {
        key: {
            privateKey: pair.privateKey,
            publicKeyXY: raw.slice(1),
            userHandle,
        },
        pkcs8,
    }
}

export const importPasskeyKey = async (
    subtle: SubtleCrypto,
    pkcs8: Uint8Array,
    publicKeyXY: Uint8Array,
    userHandle: string,
): Promise<PqePasskeyKey> => ({
    privateKey: await subtle.importKey(
        'pkcs8',
        toCryptoBuffer(pkcs8),
        ECDSA_P256,
        false,
        ['sign'],
    ),
    publicKeyXY,
    userHandle,
})

/**
 * Answers a registration challenge's creation options with a new P-256
 * passkey. The custodian offers ML-DSA first; WebCrypto has none, so this
 * registers the classical ES256 fallback the contract also accepts.
 */
export const registerPasskey = async (input: {
    subtle: SubtleCrypto
    creationOptions: PqeCreationOptions
    origin: string
}): Promise<{
    key: PqePasskeyKey
    pkcs8: Uint8Array
    attestation: PqeAttestation
}> => {
    const { key, pkcs8 } = await generatePasskeyKey(
        input.subtle,
        input.creationOptions.user.id,
    )
    const credential = await createCredential(
        deserializeCreateOptions(input.creationOptions),
        singleKeySigner(input.subtle, () => key),
        { origin: input.origin, userVerified: true },
    )
    const response = credential.response as SerializedAttestationResponse
    return {
        key,
        pkcs8,
        attestation: {
            credentialId: credential.id,
            attestationObject: b64urlToStd(response.attestationObject),
            clientDataJSON: b64urlToStd(response.clientDataJSON),
            transports: ['internal'],
        },
    }
}

/**
 * `userVerified` is claimed on every assertion: callers must have verified
 * the user (PIN or biometrics) before asking for one.
 */
export const assertPasskey = async (input: {
    subtle: SubtleCrypto
    key: PqePasskeyKey
    challenge: Uint8Array
    origin: string
}): Promise<PqeAssertion> => {
    const credentialId = deriveCredentialId(input.key.publicKeyXY)
    const credential = await assertCredential(
        {
            challenge: toCryptoBuffer(input.challenge),
            allowCredentials: [
                { type: 'public-key', id: toCryptoBuffer(credentialId) },
            ],
        },
        singleKeySigner(input.subtle, () => input.key),
        { origin: input.origin, userVerified: true },
    )
    const response = credential.response as SerializedAssertionResponse
    return {
        credentialId: bytesToB64url(credentialId),
        authenticatorData: b64urlToStd(response.authenticatorData),
        clientDataJSON: b64urlToStd(response.clientDataJSON),
        signature: b64urlToStd(response.signature),
        userHandle: response.userHandle && b64urlToStd(response.userHandle),
    }
}

export const toPqePasskey = (
    subtle: SubtleCrypto,
    key: PqePasskeyKey,
): PqePasskey => ({
    publicKey: Uint8Array.of(0x04, ...key.publicKeyXY),
    assert: ({ challenge, origin }) =>
        assertPasskey({ subtle, key, challenge, origin }),
})
