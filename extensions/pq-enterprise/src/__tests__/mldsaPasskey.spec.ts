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
import { toByteArray } from 'base64-js'
import { describe, expect, it } from 'vitest'
import { mlDsaPasskey, registerMlDsaPasskey } from '../mldsaPasskey'
import type { PqeCreationOptions } from '../models'

const ORIGIN = 'http://localhost:3000'
const seed = new Uint8Array(32).fill(9)
const creationOptions: PqeCreationOptions = {
    rp: { id: 'localhost', name: 'PQE' },
    user: { id: 'AQID', name: 'a@b.c', displayName: 'A' },
    challenge: 'Y2hhbGxlbmdl',
    pubKeyCredParams: [
        { type: 'public-key', alg: -50 },
        { type: 'public-key', alg: -7 },
    ],
}

describe('registerMlDsaPasskey', () => {
    it('attests an AKP ML-DSA-87 key over the RP id with UP and UV set', () => {
        const { attestation, passkey } = registerMlDsaPasskey({
            seed,
            creationOptions,
            origin: ORIGIN,
        })

        const object = toByteArray(attestation.attestationObject)
        const authDataAt = object.length - (37 + 16 + 2 + 32 + 2602)
        const authData = object.slice(authDataAt)
        expect(authData.slice(0, 32)).toEqual(
            sha256(new TextEncoder().encode('localhost')),
        )
        expect(authData[32]).toBe(0x45)
        expect(authData.slice(55, 87)).toEqual(sha256(passkey.publicKey))
        // COSE map {1: 7, 3: -50, -1: bstr(2592)}
        expect(Array.from(authData.slice(87, 95))).toEqual([
            0xa3, 0x01, 0x07, 0x03, 0x38, 0x31, 0x20, 0x59,
        ])
        expect(authData.slice(-2592)).toEqual(passkey.publicKey)
        expect(
            JSON.parse(
                new TextDecoder().decode(
                    toByteArray(attestation.clientDataJSON),
                ),
            ),
        ).toMatchObject({ type: 'webauthn.create', challenge: 'Y2hhbGxlbmdl' })
    })

    it('refuses a workspace that offers no ML-DSA-87', () => {
        expect(() =>
            registerMlDsaPasskey({
                seed,
                creationOptions: {
                    ...creationOptions,
                    pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
                },
                origin: ORIGIN,
            }),
        ).toThrow('ML-DSA-87')
    })
})

describe('mlDsaPasskey', () => {
    it('signs authData and the client data hash with pure ML-DSA-87', async () => {
        const passkey = mlDsaPasskey({
            seed,
            rpId: 'localhost',
            userHandle: 'AQID',
        })
        const challenge = sha256(new TextEncoder().encode('statement'))

        const assertion = await passkey.assert({ challenge, origin: ORIGIN })

        const authData = toByteArray(assertion.authenticatorData)
        const clientDataJSON = toByteArray(assertion.clientDataJSON)
        expect(authData[32]).toBe(0x05)
        expect(
            ml_dsa87.verify(
                toByteArray(assertion.signature),
                new Uint8Array([...authData, ...sha256(clientDataJSON)]),
                passkey.publicKey,
            ),
        ).toBe(true)
        expect(assertion.userHandle).toBe('AQID')
    })
})
