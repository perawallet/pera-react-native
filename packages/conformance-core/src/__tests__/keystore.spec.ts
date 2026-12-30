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

import { describe, expect, it } from 'vitest'
import type { DriverMaterial } from '@algorandfoundation/keystore-core'

import { createMemoryDriver, createMemoryKeyStore } from '../keystore'

const bytesOf = (material: DriverMaterial): Uint8Array =>
    (material as Extract<DriverMaterial, { kind: 'bytes' }>).bytes

describe('memory keystore driver', () => {
    // A shim wipes whatever buffer it is handed, so a cached plaintext would
    // sign correctly once and then sign with an all-zero key.
    it('hands out a fresh copy on every use, even after the caller wipes it', async () => {
        const driver = createMemoryDriver()
        await driver.put('key', {
            kind: 'bytes',
            bytes: new Uint8Array([1, 2, 3]),
        })

        const readAndWipe = () =>
            driver.use('key', undefined, async material => {
                const bytes = bytesOf(material)
                const copy = [...bytes]
                bytes.fill(0)
                return copy
            })

        expect(await readAndWipe()).toEqual([1, 2, 3])
        expect(await readAndWipe()).toEqual([1, 2, 3])
    })

    it('wipes what it is given once it is sealed', async () => {
        const driver = createMemoryDriver()
        const bytes = new Uint8Array([1, 2, 3])

        await driver.put('key', { kind: 'bytes', bytes })

        expect([...bytes]).toEqual([0, 0, 0])
    })

    it('refuses a CryptoKey', async () => {
        const driver = createMemoryDriver()
        const privateKey = await crypto.subtle.generateKey(
            { name: 'AES-GCM', length: 256 },
            false,
            ['encrypt'],
        )

        await expect(
            driver.put('key', { kind: 'cryptokey', privateKey }),
        ).rejects.toThrow(/cannot persist a CryptoKey/)
    })
})

describe('createMemoryKeyStore', () => {
    const shimsOn = async (
        ...args: Parameters<typeof createMemoryKeyStore>
    ): Promise<string[]> => {
        const { store } = await createMemoryKeyStore(...args)
        return (store.state.algorithms ?? [])
            .filter(({ source }) => source === 'shim')
            .map(({ algorithm }) => algorithm)
    }

    it("layers the library's default shims unless it is given its own", async () => {
        expect(await shimsOn()).not.toEqual([])
        expect(await shimsOn([])).toEqual([])
    })
})
