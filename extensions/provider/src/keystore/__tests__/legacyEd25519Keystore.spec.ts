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

// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { Store } from '@tanstack/store'
import {
    createKeyStore,
    type DriverMaterial,
    type Key,
    type KeyStoreDriver,
    type KeyStoreState,
    type SubtleShim,
} from '@algorandfoundation/keystore-core'
import { canonicalMaterial } from '../migrations/canary13'
import { ed25519FromSeed } from '../migrations/__fixtures__/keystoreFormats'
import { legacyEd25519Shim } from '../shims/legacyEd25519'

const subtle = globalThis.crypto.subtle
const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 7)
const PAYLOAD = Uint8Array.from([9, 8, 7, 6])
const KEY_ID = 'algo25-child'

const byteDriver = (
    key: Key,
    material: Uint8Array,
): KeyStoreDriver<undefined> => {
    const metas = new Map<string, Key>([[key.id, key]])
    const materials = new Map<string, Uint8Array>([[key.id, material]])
    return {
        capabilities: {
            nativeCryptoKey: false,
            interactiveUnlock: false,
            authFactors: [],
        },
        put: async (id, value: DriverMaterial) => {
            if (value.kind === 'bytes') materials.set(id, value.bytes)
        },
        use: async (id, _ctx, fn) => {
            const copy = Uint8Array.from(materials.get(id)!)
            try {
                return await fn({ kind: 'bytes', bytes: copy })
            } finally {
                copy.fill(0)
            }
        },
        remove: async id => {
            metas.delete(id)
            materials.delete(id)
        },
        putMeta: async value => {
            metas.set(value.id, value)
        },
        getMeta: async id => metas.get(id),
        listMeta: async () => [...metas.values()],
    }
}

const legacyRecord = (publicKey: Uint8Array): Key => ({
    id: KEY_ID,
    type: 'ed25519',
    algorithm: 'EdDSA',
    format: 'raw',
    extractable: false,
    keyUsages: ['sign', 'verify'],
    publicKey,
    metadata: { parentKeyId: 'algo25-seed', storage: 'bytes' },
})

const currentRecord = (publicKey: Uint8Array): Key => ({
    id: KEY_ID,
    type: 'ed25519',
    algorithm: 'Ed25519',
    format: 'pkcs8',
    extractable: false,
    keyUsages: ['sign', 'verify'],
    publicKey,
    metadata: {
        parentKeyId: 'algo25-seed',
        storage: 'bytes',
        signAlgorithm: { name: 'Ed25519' },
    },
})

const keystoreFor = async (
    record: Key,
    material: Uint8Array,
    shims: SubtleShim[],
) => {
    const keystore = createKeyStore({
        driver: byteDriver(record, material),
        store: new Store<KeyStoreState>({ keys: [], status: 'idle' }),
        subtle,
        shims,
    })
    await keystore.ready
    return keystore
}

const verifies = async (
    publicKey: Uint8Array,
    signature: Uint8Array,
): Promise<boolean> =>
    subtle.verify(
        { name: 'Ed25519' },
        await subtle.importKey(
            'raw',
            publicKey as BufferSource,
            { name: 'Ed25519' },
            false,
            ['verify'],
        ),
        signature as BufferSource,
        PAYLOAD as BufferSource,
    )

describe('an ed25519 record the boot-time repairs left in the 7.0 format', () => {
    it('fails with NotSupportedError on the bare host', async () => {
        const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
            subtle,
            SEED,
        )
        const keystore = await keystoreFor(
            legacyRecord(publicKey),
            libsodiumSecretKey,
            [],
        )

        const failure = await keystore
            .sign(KEY_ID, PAYLOAD)
            .catch((error: unknown) => error)

        expect((failure as Error).name).toBe('NotSupportedError')
    })

    it('signs for the record public key once the alias shim is in the stack', async () => {
        const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
            subtle,
            SEED,
        )
        const keystore = await keystoreFor(
            legacyRecord(publicKey),
            libsodiumSecretKey,
            [legacyEd25519Shim],
        )

        const signature = await keystore.sign(KEY_ID, PAYLOAD)

        expect(await verifies(publicKey, signature)).toBe(true)
    })

    it('signs when the material was already re-encoded to PKCS#8 but the record was never rewritten', async () => {
        const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
            subtle,
            SEED,
        )
        const keystore = await keystoreFor(
            legacyRecord(publicKey),
            canonicalMaterial('ed25519', libsodiumSecretKey),
            [legacyEd25519Shim],
        )

        const signature = await keystore.sign(KEY_ID, PAYLOAD)

        expect(await verifies(publicKey, signature)).toBe(true)
    })

    it('leaves a current record signing exactly as it does without the shim', async () => {
        const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
            subtle,
            SEED,
        )
        const pkcs8 = canonicalMaterial('ed25519', libsodiumSecretKey)
        const without = await keystoreFor(
            currentRecord(publicKey),
            Uint8Array.from(pkcs8),
            [],
        )
        const withShim = await keystoreFor(currentRecord(publicKey), pkcs8, [
            legacyEd25519Shim,
        ])

        const expected = await without.sign(KEY_ID, PAYLOAD)
        const actual = await withShim.sign(KEY_ID, PAYLOAD)

        expect(actual).toEqual(expected)
    })
})
