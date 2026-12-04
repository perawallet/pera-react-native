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

import { createPublicKey, verify, webcrypto } from 'node:crypto'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToB64url } from '@perawallet/wallet-core-passkeys/webauthn'
import { decodeFromBase64 } from '@perawallet/wallet-core-shared'
import { describe, expect, it } from 'vitest'
import { generatePasskeyKey, toPqePasskey } from '../softwarePasskey'

const subtle = webcrypto.subtle as unknown as SubtleCrypto
const ORIGIN = 'http://localhost:3000'

describe('toPqePasskey', () => {
    it('produces an ES256 assertion the server can verify against the stored key', async () => {
        const { key } = await generatePasskeyKey(
            subtle,
            bytesToB64url(Uint8Array.of(1, 2, 3)),
        )
        const challenge = sha256(new TextEncoder().encode('challenge'))
        const passkey = toPqePasskey(subtle, key)

        const assertion = await passkey.assert({ challenge, origin: ORIGIN })

        const clientDataJSON = decodeFromBase64(assertion.clientDataJSON)
        const clientData = JSON.parse(new TextDecoder().decode(clientDataJSON))
        expect(clientData).toMatchObject({
            type: 'webauthn.get',
            origin: ORIGIN,
            challenge: bytesToB64url(challenge),
        })
        const authenticatorData = decodeFromBase64(assertion.authenticatorData)
        expect(authenticatorData.slice(0, 32)).toEqual(
            sha256(new TextEncoder().encode('localhost')),
        )
        expect(authenticatorData[32] & 0x05).toBe(0x05)
        expect(passkey.publicKey[0]).toBe(0x04)
        const publicKey = createPublicKey({
            key: {
                kty: 'EC',
                crv: 'P-256',
                x: Buffer.from(passkey.publicKey.slice(1, 33)).toString(
                    'base64url',
                ),
                y: Buffer.from(passkey.publicKey.slice(33)).toString(
                    'base64url',
                ),
            },
            format: 'jwk',
        })
        const signed = Buffer.concat([
            authenticatorData,
            sha256(clientDataJSON),
        ])
        expect(
            verify(
                'sha256',
                signed,
                publicKey,
                decodeFromBase64(assertion.signature),
            ),
        ).toBe(true)
        expect(assertion.userHandle).toBe('AQID')
    })
})
