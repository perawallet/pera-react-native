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
import { beforeEach, describe, expect, test, vi } from 'vitest'
import {
    consumeKeyMaterial,
    InvalidKeyDataError,
    MaterialAccessError,
} from '@algorandfoundation/keystore-core'
import { slip10Ed25519Binding, type Slip10Ed25519Binding } from '../binding'
import { SLIP10_ED25519_ALGORITHM, withSubtleSlip10Ed25519 } from '../shim'

// Every secret buffer the derivation produces, captured to check it ends zeroed.
const produced = vi.hoisted((): Uint8Array[] => [])

vi.mock('../../secp256k1/bip39Seed', async importOriginal => {
    const actual =
        await importOriginal<typeof import('../../secp256k1/bip39Seed')>()
    return {
        ...actual,
        bip39SeedFromEntropy: async (
            subtle: SubtleCrypto,
            entropy: Uint8Array,
        ) => {
            const seed = await actual.bip39SeedFromEntropy(subtle, entropy)
            produced.push(seed)
            return seed
        },
    }
})

const host = globalThis.crypto.subtle
const PATH = "m/44'/501'/0'/0'"

const isZero = (bytes: Uint8Array): boolean => bytes.every(b => b === 0)

const capturingBinding: Slip10Ed25519Binding = {
    ...slip10Ed25519Binding,
    deriveChildPrivateKey: (seed, path) => {
        const key = slip10Ed25519Binding.deriveChildPrivateKey(seed, path)
        produced.push(key)
        return key
    },
}

const generate = (
    params: { entropy?: Uint8Array; path?: string },
    binding = capturingBinding,
) =>
    withSubtleSlip10Ed25519(host, binding).generateKey(
        {
            name: SLIP10_ED25519_ALGORITHM,
            ...params,
        } as AlgorithmIdentifier,
        false,
        ['sign', 'verify'],
    ) as Promise<CryptoKeyPair>

describe('withSubtleSlip10Ed25519', () => {
    beforeEach(() => {
        produced.length = 0
    })

    test('generateKey hands the child to the engine once and leaves no secret behind', async () => {
        const entropy = new Uint8Array(32).fill(3)

        const pair = await generate({ entropy, path: PATH })

        const [seed, child] = produced
        expect(isZero(seed)).toBe(true)
        expect(isZero(entropy)).toBe(true)
        const material = consumeKeyMaterial(pair.privateKey, m =>
            Uint8Array.from(m),
        )
        expect(material).toHaveLength(32)
        expect(isZero(child)).toBe(true)
        expect(() => consumeKeyMaterial(pair.privateKey, m => m)).toThrow()
        const publicKey = consumeKeyMaterial(pair.publicKey, m =>
            Uint8Array.from(m),
        )
        expect(publicKey).toEqual(slip10Ed25519Binding.publicKeyOf(material))
    })

    test('a non-hardened path is refused before the seed is computed', async () => {
        const entropy = new Uint8Array(32).fill(3)

        await expect(
            generate({ entropy, path: "m/44'/501'/0'/0" }),
        ).rejects.toBeInstanceOf(InvalidKeyDataError)
        expect(produced).toHaveLength(0)
        expect(isZero(entropy)).toBe(true)
    })

    test('a missing path or entropy is refused', async () => {
        const entropy = new Uint8Array(32).fill(3)

        await expect(generate({ entropy })).rejects.toBeInstanceOf(
            InvalidKeyDataError,
        )
        expect(isZero(entropy)).toBe(true)
        await expect(generate({ path: PATH })).rejects.toBeInstanceOf(
            MaterialAccessError,
        )
    })

    test('a public-key failure zeroes the child before it reaches the engine', async () => {
        const failing: Slip10Ed25519Binding = {
            ...capturingBinding,
            publicKeyOf: () => {
                throw new Error('boom')
            },
        }

        await expect(
            generate(
                { entropy: new Uint8Array(32).fill(3), path: PATH },
                failing,
            ),
        ).rejects.toThrow('boom')
        expect(produced).toHaveLength(2)
        expect(produced.every(isZero)).toBe(true)
    })

    test('other algorithms reach the host', async () => {
        const shimmed = withSubtleSlip10Ed25519(host, slip10Ed25519Binding)

        const pair = (await shimmed.generateKey({ name: 'Ed25519' }, false, [
            'sign',
            'verify',
        ])) as CryptoKeyPair

        expect(pair.privateKey.algorithm.name).toBe('Ed25519')
        const digest = await shimmed.digest('SHA-256', new Uint8Array([1]))
        expect(new Uint8Array(digest)).toEqual(
            new Uint8Array(await host.digest('SHA-256', new Uint8Array([1]))),
        )
    })
})
