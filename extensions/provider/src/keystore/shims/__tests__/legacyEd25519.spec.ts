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

import { describe, expect, it, vi } from 'vitest'
import { canonicalMaterial } from '../../migrations/canary13'
import { ed25519FromSeed } from '../../migrations/__fixtures__/keystoreFormats'
import {
    LEGACY_ED25519_ALGORITHM,
    withSubtleLegacyEd25519,
} from '../legacyEd25519'

const real = globalThis.crypto.subtle
const SEED = Uint8Array.from({ length: 32 }, (_, i) => i + 1)
const PAYLOAD = Uint8Array.from([1, 2, 3, 4])

const spyHost = (importKey?: SubtleCrypto['importKey']) => {
    const host = {
        importKey: vi.fn(
            importKey ?? ((...args: unknown[]) => callReal('importKey', args)),
        ),
        sign: vi.fn((...args: unknown[]) => callReal('sign', args)),
    }
    return host as typeof host & SubtleCrypto
}

const callReal = (method: 'importKey' | 'sign', args: unknown[]) =>
    (real[method] as (...a: unknown[]) => Promise<unknown>).call(real, ...args)

const isZero = (bytes: Uint8Array): boolean => bytes.every(b => b === 0)

describe('withSubtleLegacyEd25519', () => {
    it('hands every other algorithm to the host with the arguments it was given', async () => {
        const host = spyHost()
        const subtle = withSubtleLegacyEd25519(host)
        const { libsodiumSecretKey } = await ed25519FromSeed(real, SEED)
        const pkcs8 = canonicalMaterial('ed25519', libsodiumSecretKey)

        const ed25519Algorithm = { name: 'Ed25519' }
        const key = await subtle.importKey(
            'pkcs8',
            pkcs8 as BufferSource,
            ed25519Algorithm,
            false,
            ['sign'],
        )
        await subtle.sign(ed25519Algorithm, key, PAYLOAD as BufferSource)
        const aesKey = new Uint8Array(32)
        await subtle.importKey(
            'raw',
            aesKey as BufferSource,
            'AES-GCM',
            false,
            ['encrypt'],
        )
        await expect(
            subtle.importKey(
                'raw',
                libsodiumSecretKey as BufferSource,
                { name: 'ECDSA-secp256k1' },
                false,
                ['sign'],
            ),
        ).rejects.toThrow()

        expect(host.importKey).toHaveBeenNthCalledWith(
            1,
            'pkcs8',
            pkcs8,
            { name: 'Ed25519' },
            false,
            ['sign'],
        )
        expect(host.sign).toHaveBeenCalledWith(
            { name: 'Ed25519' },
            key,
            PAYLOAD,
        )
        expect(host.importKey.mock.calls[0][1]).toBe(pkcs8)
        expect(host.importKey.mock.calls[0][2]).toBe(ed25519Algorithm)
        expect(host.sign.mock.calls[0][0]).toBe(ed25519Algorithm)
        expect(host.importKey).toHaveBeenNthCalledWith(
            2,
            'raw',
            aesKey,
            'AES-GCM',
            false,
            ['encrypt'],
        )
        expect(host.importKey).toHaveBeenNthCalledWith(
            3,
            'raw',
            libsodiumSecretKey,
            { name: 'ECDSA-secp256k1' },
            false,
            ['sign'],
        )
    })

    it('imports a libsodium secret key under EdDSA as the PKCS#8 of its seed, and the key signs for the public half', async () => {
        const host = spyHost()
        const subtle = withSubtleLegacyEd25519(host)
        const { publicKey, libsodiumSecretKey } = await ed25519FromSeed(
            real,
            SEED,
        )

        const key = await subtle.importKey(
            'raw',
            libsodiumSecretKey as BufferSource,
            { name: LEGACY_ED25519_ALGORITHM },
            false,
            ['sign'],
        )
        const signature = await subtle.sign(
            { name: LEGACY_ED25519_ALGORITHM },
            key,
            PAYLOAD as BufferSource,
        )

        const [format, , algorithm] = host.importKey.mock.calls[0] as unknown[]
        expect(format).toBe('pkcs8')
        expect(algorithm).toEqual({ name: 'Ed25519' })
        expect(host.sign.mock.calls[0][0]).toEqual({ name: 'Ed25519' })
        const publicHandle = await real.importKey(
            'raw',
            publicKey as BufferSource,
            { name: 'Ed25519' },
            false,
            ['verify'],
        )
        expect(
            await real.verify(
                { name: 'Ed25519' },
                publicHandle,
                signature,
                PAYLOAD as BufferSource,
            ),
        ).toBe(true)
    })

    it('zeroes the PKCS#8 copy once the import settles, and leaves the caller buffer alone', async () => {
        const { libsodiumSecretKey } = await ed25519FromSeed(real, SEED)
        const original = Uint8Array.from(libsodiumSecretKey)
        const host = spyHost()

        await withSubtleLegacyEd25519(host).importKey(
            'raw',
            libsodiumSecretKey as BufferSource,
            { name: LEGACY_ED25519_ALGORITHM },
            false,
            ['sign'],
        )

        const received = host.importKey.mock.calls[0][1] as Uint8Array
        expect(received.length).toBe(48)
        expect(isZero(received)).toBe(true)
        expect(libsodiumSecretKey).toEqual(original)
    })

    it('zeroes the PKCS#8 copy when the host rejects', async () => {
        const { libsodiumSecretKey } = await ed25519FromSeed(real, SEED)
        const host = spyHost((() =>
            Promise.reject(new Error('host failed'))) as never)

        await expect(
            withSubtleLegacyEd25519(host).importKey(
                'raw',
                libsodiumSecretKey as BufferSource,
                { name: LEGACY_ED25519_ALGORITHM },
                false,
                ['sign'],
            ),
        ).rejects.toThrow('host failed')

        const received = host.importKey.mock.calls[0][1] as Uint8Array
        expect(received.length).toBe(48)
        expect(isZero(received)).toBe(true)
    })

    it('keeps the original format and bytes for a non-signing EdDSA import, under Ed25519', async () => {
        const host = spyHost((() => Promise.resolve({} as CryptoKey)) as never)
        const { publicKey } = await ed25519FromSeed(real, SEED)

        await withSubtleLegacyEd25519(host).importKey(
            'raw',
            publicKey as BufferSource,
            { name: LEGACY_ED25519_ALGORITHM },
            true,
            ['verify'],
        )

        expect(host.importKey).toHaveBeenCalledWith(
            'raw',
            publicKey,
            { name: 'Ed25519' },
            true,
            ['verify'],
        )
    })

    it('rejects EdDSA signing material of an unexpected length with the host error, not NotSupportedError', async () => {
        const host = spyHost()

        const failure = await withSubtleLegacyEd25519(host)
            .importKey(
                'raw',
                new Uint8Array(32) as BufferSource,
                { name: LEGACY_ED25519_ALGORITHM },
                false,
                ['sign'],
            )
            .catch((error: unknown) => error)

        expect((failure as Error).name).toBe('DataError')
    })
})
