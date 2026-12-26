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

import type { AlgorandApp } from '@algorandfoundation/ledger-algorand-js'
import { sha256 } from '@noble/hashes/sha2.js'
import nacl from 'tweetnacl'
import { describe, expect, it } from 'vitest'
import { KeyManagementError } from '@perawallet/wallet-core-kms'
import { concatBytes, decodeFromBase64 } from '@perawallet/wallet-core-shared'
// The signing package's copy of the backend's vectors, so every builder is
// held to the same file; it ships no testing entry.
import vectors from '../../../../signing/src/device-proof/__tests__/proof-vectors.json'
import { hardwareAccount } from '../../__tests__/algorandAccounts'
import { algorandAddressOf } from '../../accounts/vocabulary'
import { algorandDeviceAdapter } from '../../device/adapter'
import { decodeAlgorandLedgerMessage } from '../messagePayload'
import { createAlgorandLedgerTransport } from '../transport'

const vector = vectors.find(
    ({ fields, format }) => fields.chain === 'algorand' && format === 'ledger',
)!
const hardware = algorandDeviceAdapter.proof!.hardware!

const VECTOR_KEY = nacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1))
const DOMAIN_HASH = sha256(new TextEncoder().encode('device.perawallet.app'))

const jsonOf = (fields: typeof vector.fields) =>
    new TextDecoder().decode(
        decodeFromBase64(
            decodeAlgorandLedgerMessage(hardware.payloadOf(fields)).data,
        ),
    )

/** Signs as the Algorand app does: both hashes, no prefix, own key and domain checked. */
const vectorApp = {
    signData: async ({
        data,
        signer,
        domain,
        authenticationData,
    }: Parameters<AlgorandApp['signData']>[0]) => {
        expect(signer).toEqual(VECTOR_KEY.publicKey)
        expect(sha256(new TextEncoder().encode(domain))).toEqual(
            authenticationData.slice(0, 32),
        )
        return {
            signature: nacl.sign.detached(
                concatBytes(
                    sha256(decodeFromBase64(data)),
                    sha256(authenticationData),
                ),
                VECTOR_KEY.secretKey,
            ),
        }
    },
} as unknown as AlgorandApp

describe('the Algorand Ledger device proof', () => {
    it('carries the shared vector byte for byte', () => {
        expect(jsonOf(vector.fields)).toBe(vector.message)
    })

    it('has exactly eight fields, no dates, and the network id unencoded', () => {
        const siwa = JSON.parse(jsonOf(vector.fields))

        expect(Object.keys(siwa)).toEqual([
            'account_address',
            'chain_id',
            'domain',
            'nonce',
            'statement',
            'type',
            'uri',
            'version',
        ])
        expect(siwa.uri).toContain(`?network=${vector.fields.network}&`)
    })

    it('names the signer, the domain and its hash for the device', () => {
        const message = decodeAlgorandLedgerMessage(
            hardware.payloadOf(vector.fields),
        )

        expect(message).toEqual({
            data: expect.any(String),
            signerPublicKey: VECTOR_KEY.publicKey,
            domain: 'device.perawallet.app',
            authenticatorData: DOMAIN_HASH,
            scope: 1,
            encoding: 'base64',
        })
    })

    it('comes back from the Ledger transport as the signature the backend accepts', async () => {
        const transport = createAlgorandLedgerTransport(
            { close: async () => undefined },
            vectorApp,
        )

        const signature = await transport.signMessage(
            0,
            hardware.payloadOf(vector.fields),
        )

        expect(hardware.encodeSignature(signature)).toBe(vector.signature)
        // The backend's rule, over the file's own message.
        expect(
            nacl.sign.detached.verify(
                concatBytes(
                    sha256(new TextEncoder().encode(vector.message)),
                    sha256(DOMAIN_HASH),
                ),
                signature,
                VECTOR_KEY.publicKey,
            ),
        ).toBe(true)
    })

    it('is signed by the account itself when it was rekeyed', () => {
        const account = hardwareAccount(vector.fields.address, {
            authorityAddress:
                'QE4XODVIPULV6VVDKRTMGTD6ZTFY3CURWTXDPIS56YHVXD6JWOKORTLPBU',
        })

        const { signerPublicKey } = decodeAlgorandLedgerMessage(
            hardware.payloadOf({
                ...vector.fields,
                address: algorandAddressOf(account)!,
            }),
        )

        expect(signerPublicKey).toEqual(VECTOR_KEY.publicKey)
    })

    it('is unusable when the bytes to sign start with MX', () => {
        const fields = { ...vector.fields, nonce: 'faf7'.padStart(64, '0') }

        expect(
            new TextDecoder().decode(
                sha256(new TextEncoder().encode(jsonOf(fields))).slice(0, 2),
            ),
        ).toBe('MX')
        expect(hardware.isUsable(fields)).toBe(false)
        expect(hardware.isUsable(vector.fields)).toBe(true)
    })

    it.each([0, 63, 65])('refuses a signature of %i bytes', length => {
        expect(() => hardware.encodeSignature(new Uint8Array(length))).toThrow(
            KeyManagementError,
        )
    })
})
