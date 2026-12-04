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

import { describe, expect, it, vi } from 'vitest'
import { registerMlDsaPasskey } from '@perawallet/wallet-extension-pq-enterprise'
import { openPasskey, sealPasskey } from '../sealedKey'

vi.mock('@algorandfoundation/react-native-keystore', () => ({
    readMasterKey: async () => new Uint8Array(32).fill(1),
    sealData: async (_subtle: unknown, _key: unknown, data: string) =>
        `sealed:${data}`,
    openData: async (_subtle: unknown, _key: unknown, sealed: string) =>
        sealed.replace('sealed:', ''),
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({ keystoreSubtle: {} }))

describe('sealPasskey', () => {
    it('opens to the same ML-DSA key and wipes the seed it sealed', async () => {
        const seed = new Uint8Array(32).fill(7)
        const { secret, passkey } = registerMlDsaPasskey({
            seed,
            origin: 'http://localhost:3000',
            creationOptions: {
                rp: { id: 'localhost', name: 'PQE' },
                user: { id: 'AQID', name: 'a', displayName: 'A' },
                challenge: 'AA',
                pubKeyCredParams: [{ type: 'public-key', alg: -50 }],
            },
        })

        const stored = await sealPasskey(secret)
        const opened = await openPasskey(stored)

        expect(seed.every(byte => byte === 0)).toBe(true)
        expect(opened.publicKey).toEqual(passkey.publicKey)
        expect(stored).toMatchObject({ rpId: 'localhost', userHandle: 'AQID' })
    })
})
