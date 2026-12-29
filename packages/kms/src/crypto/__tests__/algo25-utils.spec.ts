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

import { afterEach, describe, it, expect, vi } from 'vitest'
import {
    algo25PublicKeyFromSeed,
    algo25SecretKeyToIndices,
    algo25SeedToIndices,
    indicesToAlgo25Seed,
} from '../algo25-utils'
import { mnemonicWordsToIndices } from '../mnemonic-indices'

// THROWAWAY TEST VECTOR, published in source; NEVER fund it. Its algo25
// address is T2A7FPKQ3YON2JT5A5CSN4JWNDMUGJY6WX4H6HEH2UPKWSPSPBG5O7X4UM.
const TEST_MNEMONIC =
    'evoke unique jaguar rapid silent sister kingdom farm anger brother begin fluid brave sister mixture wedding suffer spin spatial combine ginger neutral lunch absorb upset'
const TEST_PUBLIC_KEY_HEX =
    '9e81f2bd50de1cdd267d074526f13668d943271eb5f87f1c87d51eab49f2784d'

const digests = vi.hoisted(() => [] as Uint8Array[])
vi.mock('crypto', async importOriginal => {
    const original = await importOriginal<typeof import('crypto')>()
    return {
        ...original,
        createHash: (algorithm: string) => {
            const hash = original.createHash(algorithm)
            const digest = hash.digest.bind(hash)
            hash.digest = (() => {
                const bytes = digest()
                digests[digests.length] = bytes
                return bytes
            }) as typeof hash.digest
            return hash
        },
    }
})

describe('algo25SecretKeyToIndices', () => {
    it('truncates a 64-byte keypair to the 32-byte seed before encoding', () => {
        const secretKey = new Uint8Array(64).fill(7)
        const seed = new Uint8Array(32).fill(7)

        expect(Array.from(algo25SecretKeyToIndices(secretKey))).toEqual(
            Array.from(algo25SeedToIndices(seed)),
        )
    })

    it('leaves the caller-owned secret key untouched', () => {
        const secretKey = new Uint8Array(64).fill(0xff)

        algo25SecretKeyToIndices(secretKey)

        expect(Array.from(secretKey)).toEqual(Array(64).fill(0xff))
    })

    it('rejects a buffer shorter than a 32-byte seed', () => {
        expect(() =>
            algo25SecretKeyToIndices(new Uint8Array(16).fill(3)),
        ).toThrow(RangeError)
    })
})

describe('algo25PublicKeyFromSeed', () => {
    it('derives the Ed25519 public key the algo25 account signs with', () => {
        const seed = indicesToAlgo25Seed(
            mnemonicWordsToIndices(TEST_MNEMONIC.split(' '))!,
        )

        const publicKey = algo25PublicKeyFromSeed(seed)

        expect(Buffer.from(publicKey).toString('hex')).toBe(TEST_PUBLIC_KEY_HEX)
    })

    it('leaves the caller-owned seed untouched', () => {
        const seed = new Uint8Array(32).fill(9)

        algo25PublicKeyFromSeed(seed)

        expect(seed).toEqual(new Uint8Array(32).fill(9))
    })
})

describe('algo25SeedToIndices', () => {
    it.each([
        ['zeros', new Uint8Array(32), [...Array<number>(24).fill(0), 943]],
        [
            'ones',
            new Uint8Array(32).fill(255),
            [...Array<number>(23).fill(2047), 7, 24],
        ],
        [
            'counting',
            Uint8Array.from({ length: 32 }, (_, i) => i),
            [
                256, 64, 12, 642, 96, 14, 578, 80, 1035, 417, 1080, 7, 273,
                1572, 1284, 168, 1814, 770, 100, 1421, 449, 1082, 1991, 0, 433,
            ],
        ],
    ])('encodes the %s seed to its 25 indices', (_label, seed, expected) => {
        expect(Array.from(algo25SeedToIndices(seed))).toEqual(expected)
    })

    it('builds no plain array of the indices, which nothing could zero', () => {
        const seed = Uint8Array.from({ length: 32 }, (_, i) => i)
        const push = Array.prototype.push
        const from = Uint16Array.from
        const pushed: unknown[] = []
        let arraysCopied = 0
        Array.prototype.push = function (...values) {
            pushed[pushed.length] = values
            return push.apply(this, values)
        }
        Uint16Array.from = ((...args: Parameters<typeof from>) => {
            arraysCopied += 1
            return from.apply(Uint16Array, args)
        }) as typeof from
        try {
            algo25SeedToIndices(seed)
        } finally {
            Array.prototype.push = push
            Uint16Array.from = from
        }

        expect(pushed).toEqual([])
        expect(arraysCopied).toBe(0)
    })

    it.each([
        ['encoding', () => algo25SeedToIndices(new Uint8Array(32).fill(9))],
        [
            'decoding',
            () =>
                indicesToAlgo25Seed(
                    mnemonicWordsToIndices(TEST_MNEMONIC.split(' '))!,
                ),
        ],
    ])('zeroes the checksum digest after %s', (_label, run) => {
        digests.length = 0

        run()

        expect(digests).toHaveLength(1)
        expect(digests[0]).toEqual(Buffer.alloc(32))
    })
})

describe('algo25 checksum scratch', () => {
    const NativeUint16Array = Uint16Array

    /** Collects the one-element buffers the encoding allocates. */
    const captureScratch = ({ failsOnUse = false } = {}) => {
        const scratch: Uint16Array[] = []
        vi.stubGlobal(
            'Uint16Array',
            class extends NativeUint16Array {
                constructor(length: number) {
                    super(length)
                    if (length === 1) scratch[scratch.length] = this
                }

                override get length(): number {
                    if (failsOnUse && super.length === 1) {
                        throw new Error('packing failed')
                    }
                    return super.length
                }
            },
        )
        return scratch
    }

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('zeroes the checksum index it unpacks', () => {
        const scratch = captureScratch()

        algo25SeedToIndices(new Uint8Array(32).fill(9))

        expect(scratch).toHaveLength(1)
        expect(scratch[0][0]).toBe(0)
    })

    it('zeroes the digest even when packing it fails', () => {
        digests.length = 0
        captureScratch({ failsOnUse: true })

        expect(() => algo25SeedToIndices(new Uint8Array(32))).toThrow(
            'packing failed',
        )
        expect(digests).toEqual([Buffer.alloc(32)])
    })
})
