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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import nacl from 'tweetnacl'

const { withSeedMaterial } = vi.hoisted(() => ({ withSeedMaterial: vi.fn() }))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    kmsCore: { withSeedMaterial },
}))

import { SIGNING_ACCESS_DOMAIN } from '@perawallet/wallet-core-kms'
import {
    deleteVerified,
    migrationId,
    readValue,
    type SecretProof,
} from '@perawallet/wallet-core-shared'
import { legacySecretProof } from '../legacySecretProof'

const SEED = new Uint8Array(32).fill(3)
const legacySecretKey = (): Uint8Array =>
    nacl.sign.keyPair.fromSeed(SEED).secretKey
const ENTROPY = new Uint8Array(32).fill(8)

const remove = vi.fn(async () => {})

const run = (proof: SecretProof) =>
    deleteVerified({
        mechanism: 'legacy-wipe',
        migrationId: migrationId('legacy-wipe/store'),
        secrets: readValue([proof]),
        remove,
    })

// Mirrors the keystore: hands the handler a buffer it zeroes afterwards.
const holdMaterial = (material: Uint8Array | null) => {
    withSeedMaterial.mockImplementation(
        async (
            _keyId: string,
            _domain: string,
            handler: (bytes: Uint8Array) => unknown,
        ) => {
            if (material === null) return null
            const bytes = Uint8Array.from(material)
            try {
                return await handler(bytes)
            } finally {
                bytes.fill(0)
            }
        },
    )
}

beforeEach(() => {
    withSeedMaterial.mockReset()
    remove.mockClear()
})

describe('legacySecretProof', () => {
    describe('a single key', () => {
        it('applies when the replacement seed signs with the same key', async () => {
            holdMaterial(SEED)
            const secretKey = legacySecretKey()

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: secretKey },
                    'kp-1',
                ),
            )

            expect(result).toEqual({ outcome: 'applied', proved: 1 })
            expect(withSeedMaterial).toHaveBeenCalledWith(
                'kp-1',
                SIGNING_ACCESS_DOMAIN,
                expect.any(Function),
            )
            expect(remove).toHaveBeenCalledOnce()
        })

        it('leaves the legacy copy intact for the caller to scrub', async () => {
            holdMaterial(SEED)
            const secretKey = legacySecretKey()

            await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: secretKey },
                    'kp-1',
                ),
            )

            expect(secretKey.some(byte => byte !== 0)).toBe(true)
        })

        it('refuses when the replacement seed is another key', async () => {
            holdMaterial(new Uint8Array(32).fill(4))

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: legacySecretKey() },
                    'kp-1',
                ),
            )

            expect(result).toEqual({ outcome: 'refused', reason: 'mismatch' })
            expect(remove).not.toHaveBeenCalled()
        })

        it('refuses when the keystore has no seed behind the key', async () => {
            holdMaterial(null)

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: legacySecretKey() },
                    'kp-1',
                ),
            )

            expect(result).toEqual({
                outcome: 'refused',
                reason: 'no-replacement',
            })
        })

        it('refuses when the seed could not be unsealed', async () => {
            withSeedMaterial.mockRejectedValue(new Error('locked'))

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: legacySecretKey() },
                    'kp-1',
                ),
            )

            expect(result).toEqual({
                outcome: 'refused',
                reason: 'replacement-unread',
            })
        })

        it('refuses a replacement that is entropy, not an algo25 seed', async () => {
            holdMaterial(new Uint8Array(16).fill(8))

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: legacySecretKey() },
                    'kp-1',
                ),
            )

            expect(result.outcome).toBe('refused')
            expect(remove).not.toHaveBeenCalled()
        })

        it('refuses 32 bytes of entropy as a mismatch, since they derive a different public key', async () => {
            holdMaterial(new Uint8Array(32).fill(8))

            const result = await run(
                legacySecretProof(
                    { kind: 'account-key', bytes: legacySecretKey() },
                    'kp-1',
                ),
            )

            expect(result).toEqual({ outcome: 'refused', reason: 'mismatch' })
            expect(remove).not.toHaveBeenCalled()
        })
    })

    describe('an HD wallet', () => {
        it('applies when the entropy is equal', async () => {
            holdMaterial(ENTROPY)

            const result = await run(
                legacySecretProof(
                    { kind: 'hd-wallet', bytes: Uint8Array.from(ENTROPY) },
                    'kp-1',
                ),
            )

            expect(result).toEqual({ outcome: 'applied', proved: 1 })
        })

        it('refuses when the entropy differs', async () => {
            holdMaterial(new Uint8Array(32).fill(9))

            const result = await run(
                legacySecretProof(
                    { kind: 'hd-wallet', bytes: Uint8Array.from(ENTROPY) },
                    'kp-1',
                ),
            )

            expect(result).toEqual({ outcome: 'refused', reason: 'mismatch' })
        })

        it('refuses when the entropy record is missing', async () => {
            holdMaterial(null)

            const result = await run(
                legacySecretProof(
                    { kind: 'hd-wallet', bytes: Uint8Array.from(ENTROPY) },
                    'kp-1',
                ),
            )

            expect(result).toEqual({
                outcome: 'refused',
                reason: 'no-replacement',
            })
        })
    })
})
