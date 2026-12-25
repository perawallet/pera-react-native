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
import { fastArgon2idDerive } from '../../__tests__/fastArgon2'
import {
    PIN_KDF_PARAMS,
    deriveAttemptKey,
    deriveBiometricKey,
    deriveSlotKey,
    openKey,
    sealKey,
} from '../slotCrypto'

const argon = vi.hoisted(() => ({ calls: [] as Uint8Array[] }))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    argon2idDerive: (
        message: Uint8Array,
        nonce: Uint8Array,
        params: Parameters<typeof fastArgon2idDerive>[2],
    ) => {
        argon.calls.push(message)
        return fastArgon2idDerive(message, nonce, params)
    },
}))

const digests = vi.hoisted(() => ({ issued: [] as Uint8Array[] }))

vi.mock('crypto', async importOriginal => {
    const real = await importOriginal<typeof import('crypto')>()
    const createHmac: typeof real.createHmac = (...args) => {
        const hmac = real.createHmac(...args)
        const digest = hmac.digest.bind(hmac)
        return Object.assign(hmac, {
            digest: () => {
                const out = digest()
                digests.issued.push(out)
                return out
            },
        })
    }
    return { ...real, default: { ...real, createHmac }, createHmac }
})

const bytes = (fill: number, length = 32) => new Uint8Array(length).fill(fill)

describe('sealKey / openKey', () => {
    it('opens what it sealed', async () => {
        const sealed = await sealKey(bytes(1), bytes(7))

        expect(await openKey(bytes(1), sealed)).toEqual(bytes(7))
    })

    it('returns null for the wrong wrapping key', async () => {
        const sealed = await sealKey(bytes(1), bytes(7))

        expect(await openKey(bytes(2), sealed)).toBeNull()
    })

    it('returns null when the ciphertext was altered', async () => {
        const sealed = await sealKey(bytes(1), bytes(7))
        const content = Buffer.from(sealed.content, 'base64')
        content[0] ^= 1

        expect(
            await openKey(bytes(1), {
                ...sealed,
                content: content.toString('base64'),
            }),
        ).toBeNull()
    })

    it('draws a fresh IV for every seal', async () => {
        const first = await sealKey(bytes(1), bytes(7))
        const second = await sealKey(bytes(1), bytes(7))

        expect(first.iv).not.toBe(second.iv)
        expect(Buffer.from(first.iv, 'base64')).toHaveLength(12)
    })

    it('refuses a wrapping key that is not 32 bytes', async () => {
        await expect(sealKey(bytes(1, 16), bytes(7))).rejects.toThrow()
    })
})

describe('deriveSlotKey', () => {
    const salt = bytes(9, 16)

    it('is deterministic for the same inputs', async () => {
        const a = await deriveSlotKey(bytes(1), '123456', salt, PIN_KDF_PARAMS)
        const b = await deriveSlotKey(bytes(1), '123456', salt, PIN_KDF_PARAMS)

        expect(a).toEqual(b)
        expect(a).toHaveLength(32)
    })

    it.each([
        ['PIN', [bytes(1), '123457', bytes(9, 16)]],
        ['salt', [bytes(1), '123456', bytes(8, 16)]],
        ['hardware secret', [bytes(2), '123456', bytes(9, 16)]],
    ] as const)('changes when the %s changes', async (_label, args) => {
        const base = await deriveSlotKey(
            bytes(1),
            '123456',
            salt,
            PIN_KDF_PARAMS,
        )
        const other = await deriveSlotKey(
            args[0],
            args[1],
            args[2],
            PIN_KDF_PARAMS,
        )

        expect(other).not.toEqual(base)
    })

    it('zeroes the encoded PIN once derived', async () => {
        argon.calls.length = 0

        await deriveSlotKey(bytes(1), '123456', salt, PIN_KDF_PARAMS)

        expect(argon.calls[0]).toEqual(new Uint8Array(6))
    })

    it('pins the production cost', () => {
        expect(PIN_KDF_PARAMS).toEqual({
            kind: 'argon2id',
            timeCost: 3,
            memoryCost: 64,
            parallelism: 1,
        })
    })
})

describe('deriveAttemptKey', () => {
    it('differs from a slot key under the same hardware secret', async () => {
        const attempt = await deriveAttemptKey(bytes(1))
        const slot = await deriveSlotKey(
            bytes(1),
            '123456',
            bytes(9, 16),
            PIN_KDF_PARAMS,
        )

        expect(attempt).toHaveLength(32)
        expect(attempt).not.toEqual(slot)
        expect(await deriveAttemptKey(bytes(1))).toEqual(attempt)
    })
})

describe('HMAC-derived keys', () => {
    it.each([
        [
            'slot',
            () =>
                deriveSlotKey(bytes(1), '123456', bytes(2, 16), PIN_KDF_PARAMS),
        ],
        ['attempt', () => deriveAttemptKey(bytes(1))],
        ['biometric', () => deriveBiometricKey(bytes(1), bytes(3))],
    ])(
        'leaves no copy of the %s key in the digest buffer',
        async (_name, derive) => {
            digests.issued.length = 0

            const key = await derive()

            expect(key.some(byte => byte !== 0)).toBe(true)
            expect(digests.issued).toHaveLength(1)
            expect(digests.issued[0].every(byte => byte === 0)).toBe(true)
        },
    )
})
