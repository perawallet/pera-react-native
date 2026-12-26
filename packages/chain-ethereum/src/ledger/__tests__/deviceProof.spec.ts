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

import type Eth from '@ledgerhq/hw-app-eth'
import {
    bytesToHex,
    hashMessage,
    hexToBytes,
    hexToString,
    recoverMessageAddress,
    type Hex,
} from 'viem'
import { describe, expect, it } from 'vitest'
// The signing package's copy of the backend's vectors, so every builder is
// held to the same file; it ships no testing entry.
import vectors from '../../../../signing/src/device-proof/__tests__/proof-vectors.json'
import { EVM_TEST_CHAINS } from '../../__tests__/evm-chains'
import { createEvmDeviceAdapter } from '../../device/adapter'
import { decodeEthereumLedgerMessage } from '../messagePayload'
import { createEthereumLedgerTransport } from '../transport'

const vector = vectors.find(
    ({ fields, format }) => fields.chain === 'evm' && format === 'ledger',
)!

const hardwareOf = (chain: (typeof EVM_TEST_CHAINS)[number]) =>
    createEvmDeviceAdapter(chain).proof!.hardware!
const hardware = hardwareOf(EVM_TEST_CHAINS[0])

const signatureEndingIn = (v: number) => {
    const signature = hexToBytes(vector.signature as Hex)
    signature[64] = v
    return signature
}
const VECTOR_RS = vector.signature.slice(0, -2)

/** Holds the vector's signature, as `hw-app-eth` returns it, for the vector's digest only. */
const vectorApp = {
    signPersonalMessage: async (_path: string, messageHex: string) => {
        expect(hashMessage({ raw: `0x${messageHex}` })).toBe(
            hashMessage(vector.message),
        )
        return {
            r: vector.signature.slice(2, 66),
            s: vector.signature.slice(66, 130),
            v: Number.parseInt(vector.signature.slice(130), 16),
        }
    },
} as unknown as Eth

describe('the EVM Ledger device proof', () => {
    it.each(EVM_TEST_CHAINS)(
        'carries the shared vector byte for byte on $descriptor.id',
        chain => {
            const message = decodeEthereumLedgerMessage(
                hardwareOf(chain).payloadOf(vector.fields),
            )

            expect(message).toEqual({
                kind: 'personal',
                message: bytesToHex(new TextEncoder().encode(vector.message)),
                signer: vector.fields.address,
            })
        },
    )

    it('comes back from the Ledger transport as the signature the backend accepts', async () => {
        const transport = createEthereumLedgerTransport(
            { close: async () => undefined },
            vectorApp,
        )
        const payload = hardware.payloadOf(vector.fields)

        const signature = hardware.encodeSignature(
            await transport.signMessage(0, payload),
        )

        expect(signature).toBe(vector.signature)
        // The backend's rule: the text as personal_sign, compared in lowercase.
        const decoded = decodeEthereumLedgerMessage(payload)
        if (decoded.kind !== 'personal') throw new Error('not a text message')
        const signer = await recoverMessageAddress({
            message: hexToString(decoded.message),
            signature: signature as Hex,
        })
        expect(signer.toLowerCase()).toBe(vector.fields.address)
    })

    it.each([
        [0, '1b'],
        [1, '1c'],
    ])('encodes a v of %i as %s', (v, ending) => {
        expect(hardware.encodeSignature(signatureEndingIn(v))).toBe(
            `${VECTOR_RS}${ending}`,
        )
    })

    it.each([2, 27, 28, 255])('refuses a v of %i', v => {
        expect(() => hardware.encodeSignature(signatureEndingIn(v))).toThrow(
            'malformed',
        )
    })

    it.each([0, 64, 66])('refuses a signature of %i bytes', length => {
        expect(() => hardware.encodeSignature(new Uint8Array(length))).toThrow(
            'malformed',
        )
    })

    it('is always usable: personal_sign bytes never start with MX', () => {
        expect(hardware.isUsable(vector.fields)).toBe(true)
        expect(
            hardware.isUsable({
                ...vector.fields,
                nonce: 'faf7'.padStart(64, '0'),
            }),
        ).toBe(true)
    })
})
