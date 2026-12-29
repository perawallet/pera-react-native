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

import { describe, it, expect } from 'vitest'
import nacl from 'tweetnacl'
import {
    encodeToBase64,
    decodeFromBase64,
} from '@perawallet/wallet-core-shared'
import { mnemonicWordsToIndices } from '@perawallet/wallet-core-kms'
import { backupIndicesToKey, generateBackupCipherKey } from '../asb-crypto'
import {
    SecureBackupAccountKind,
    SecureBackupErrorReason,
    SecureBackupImportError,
    type SecureBackupEnvelope,
} from '@perawallet/wallet-core-backup'
import { AsbErrorReason, AsbImportError } from '@perawallet/wallet-core-backup'
import { decryptBackupPayload } from '../decrypt-backup-payload'

const RECOVERY_MNEMONIC =
    'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const RECOVERY_INDICES = mnemonicWordsToIndices(RECOVERY_MNEMONIC.split(' '))!

// The addresses the seeds `fill(7)`, `fill(3)` and all-zero derive.
const SEED_7_ADDRESS =
    '5JFGYY7CTRJAVPXVKB5RGLWF7GKUO5VOX27HXESCD3VGSFCG2IWAKDM5YU'
const SEED_3_ADDRESS =
    '5VESRRRI2HBMN2XJAM4JAWMVMEUVSJZ2LRR7SNRWYFDBJLEHG7I2572N4M'
const ZERO_SEED_ADDRESS =
    'HNVCPPGOW2SC2YVDVDICU3YNONSTEFLXDXREHJR2YBEKDC2Z3IUZSC6YGI'

// Helper: produce a valid ARC-35 envelope for the given plaintext + mnemonic.
// Mirrors what the iOS/Android creators do: secretbox-encrypt, prepend nonce,
// base64 the result, embed in the JSON envelope.
const buildEnvelope = (
    plaintext: object,
    indices: Uint16Array,
    overrides?: Partial<SecureBackupEnvelope>,
): SecureBackupEnvelope => {
    const seed = backupIndicesToKey(indices)
    const key = generateBackupCipherKey(seed)
    const nonce = nacl.randomBytes(24)
    // jsdom's TextEncoder returns a Uint8Array from a different realm than
    // Node's globals; tweetnacl's `instanceof Uint8Array` check fails on it.
    // Re-wrap with `Uint8Array.from` to keep this test environment-agnostic.
    const box = nacl.secretbox(
        Uint8Array.from(new TextEncoder().encode(JSON.stringify(plaintext))),
        nonce,
        key,
    )
    const combined = new Uint8Array(24 + box.length)
    combined.set(nonce, 0)
    combined.set(box, 24)
    return {
        version: '1.0',
        suite: 'HMAC-SHA256:sodium_secretbox_easy',
        ciphertext: encodeToBase64(combined),
        ...overrides,
    }
}

describe('decryptBackupPayload', () => {
    it('decrypts a single-account payload and normalizes shape', () => {
        const privateKey = new Uint8Array(64).fill(7)
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address: SEED_7_ADDRESS,
                        name: 'My Single',
                        account_type: 'single',
                        private_key: encodeToBase64(privateKey),
                    },
                ],
                provider_name: 'Pera Wallet',
                device_id: 'dev-abc',
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.providerName).toBe('Pera Wallet')
        expect(result.deviceId).toBe('dev-abc')
        expect(result.accounts).toHaveLength(1)
        expect(result.accounts[0].kind).toBe(SecureBackupAccountKind.Single)
        expect(result.accounts[0].name).toBe('My Single')
        expect(result.accounts[0].address).toBe(SEED_7_ADDRESS)
        expect(result.accounts[0].privateKey).not.toBeNull()
        expect(Array.from(result.accounts[0].privateKey!)).toEqual(
            Array.from(privateKey),
        )
    })

    it('decrypts a watch-account payload (null privateKey)', () => {
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address:
                            '7TTLR5VQAY5YVQ5QV4IBOVIKUULGVNPURNWM5NG7M7ELEOQPVROA4CS3FM',
                        name: 'Watcher',
                        account_type: 'watch',
                        private_key: '',
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)
        expect(result.accounts).toHaveLength(1)
        expect(result.accounts[0].kind).toBe(SecureBackupAccountKind.Watch)
        expect(result.accounts[0].privateKey).toBeNull()
        expect(result.accounts[0].name).toBe('Watcher')
        expect(result.providerName).toBeNull()
        expect(result.deviceId).toBeNull()
    })

    it('drops malformed account rows but keeps the valid ones', () => {
        const validPrivateKey = encodeToBase64(new Uint8Array(64).fill(3))
        const envelope = buildEnvelope(
            {
                accounts: [
                    null,
                    { not: 'an account' },
                    { address: 'A', account_type: 'unknown' },
                    {
                        address: SEED_3_ADDRESS,
                        account_type: 'single',
                        private_key: validPrivateKey,
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)
        expect(result.accounts).toHaveLength(1)
        expect(result.accounts[0].kind).toBe(SecureBackupAccountKind.Single)
        expect(result.unreadableAccountCount).toBe(0)
    })

    const usableRow = {
        address: SEED_7_ADDRESS,
        account_type: 'single',
        private_key: encodeToBase64(new Uint8Array(32).fill(7)),
    }
    const seedKey = encodeToBase64(new Uint8Array(32).fill(3))
    const unreadableRows: [string, object][] = [
        ['no address', { account_type: 'single', private_key: seedKey }],
        ['no key', { address: SEED_3_ADDRESS, account_type: 'single' }],
        [
            'an empty key',
            {
                address: SEED_3_ADDRESS,
                account_type: 'single',
                private_key: '',
            },
        ],
        [
            'an undecodable key',
            {
                address: SEED_3_ADDRESS,
                account_type: 'single',
                private_key: 'not-a-key',
            },
        ],
        [
            'a key of the wrong length',
            {
                address: SEED_3_ADDRESS,
                account_type: 'single',
                private_key: encodeToBase64(new Uint8Array(31).fill(3)),
            },
        ],
        ['no account type', { address: SEED_3_ADDRESS, private_key: seedKey }],
        [
            'a watched address that is not valid',
            { address: 'NOT_AN_ADDRESS', account_type: 'watch' },
        ],
    ]

    it.each(unreadableRows)('counts a row with %s', (_case, row) => {
        const envelope = buildEnvelope(
            { accounts: [usableRow, row] },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.accounts.map(a => a.address)).toEqual([SEED_7_ADDRESS])
        expect(result.unreadableAccountCount).toBe(1)
    })

    const skippedRows: [string, unknown][] = [
        ['is not an object', 'row'],
        ['has neither an address nor a key', { name: 'Empty' }],
        [
            'has an account type this format does not carry',
            { address: SEED_3_ADDRESS, account_type: 'ledger' },
        ],
        [
            'is a broken copy of an account that was read',
            { address: SEED_7_ADDRESS, account_type: 'single' },
        ],
    ]

    it.each(skippedRows)('does not count a row that %s', (_case, row) => {
        const envelope = buildEnvelope(
            { accounts: [usableRow, row] },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.accounts).toHaveLength(1)
        expect(result.unreadableAccountCount).toBe(0)
    })

    it('returns no accounts and the count when every row is unreadable', () => {
        const envelope = buildEnvelope(
            { accounts: unreadableRows.map(([, row]) => row) },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.accounts).toEqual([])
        expect(result.unreadableAccountCount).toBe(unreadableRows.length)
    })

    it('lists a single row under the address its key derives, without its declared name', () => {
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address: SEED_3_ADDRESS,
                        name: 'My Savings',
                        account_type: 'single',
                        private_key: encodeToBase64(new Uint8Array(64).fill(7)),
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.accounts).toHaveLength(1)
        expect(result.accounts[0]).toMatchObject({
            address: SEED_7_ADDRESS,
            name: null,
        })
    })

    it('drops a rebound row whose key another row already lists', () => {
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address: SEED_3_ADDRESS,
                        name: 'Rekeyed',
                        account_type: 'single',
                        private_key: encodeToBase64(new Uint8Array(64).fill(7)),
                    },
                    {
                        address: SEED_7_ADDRESS,
                        name: 'Auth',
                        account_type: 'single',
                        private_key: encodeToBase64(new Uint8Array(32).fill(7)),
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)

        expect(result.accounts).toHaveLength(1)
        expect(result.accounts[0]).toMatchObject({
            address: SEED_7_ADDRESS,
            name: 'Auth',
        })
        expect(result.unreadableAccountCount).toBe(0)
    })

    it('reports InvalidRecoveryKey when the recovery key is malformed', () => {
        const envelope = buildEnvelope({ accounts: [] }, RECOVERY_INDICES)
        const corrupted = mnemonicWordsToIndices(RECOVERY_MNEMONIC.split(' '))!
        corrupted[11] = 0 // breaks the BIP-39 checksum
        try {
            decryptBackupPayload(envelope, corrupted)
            throw new Error('expected throw')
        } catch (e) {
            expect(e).toBeInstanceOf(SecureBackupImportError)
            expect((e as SecureBackupImportError).reason).toBe(
                SecureBackupErrorReason.InvalidRecoveryKey,
            )
        }
    })

    it('reports DecryptionFailed when the mnemonic does not match the backup', () => {
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address: 'X',
                        account_type: 'single',
                        private_key: encodeToBase64(new Uint8Array(64)),
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        // A different valid 12-word phrase (also a known BIP-39 vector).
        const wrong = mnemonicWordsToIndices(
            'legal winner thank year wave sausage worth useful legal winner thank yellow'.split(
                ' ',
            ),
        )!
        try {
            decryptBackupPayload(envelope, wrong)
            throw new Error('expected throw')
        } catch (e) {
            expect(e).toBeInstanceOf(SecureBackupImportError)
            expect((e as SecureBackupImportError).reason).toBe(
                SecureBackupErrorReason.DecryptionFailed,
            )
        }
    })

    it('reports MalformedPayload when the plaintext lacks an accounts array', () => {
        const envelope = buildEnvelope(
            { provider_name: 'no accounts here' },
            RECOVERY_INDICES,
        )
        try {
            decryptBackupPayload(envelope, RECOVERY_INDICES)
            throw new Error('expected throw')
        } catch (e) {
            expect(e).toBeInstanceOf(SecureBackupImportError)
            expect((e as SecureBackupImportError).reason).toBe(
                SecureBackupErrorReason.MalformedPayload,
            )
        }
    })

    it('reports MalformedPayload when no rows survive validation', () => {
        const envelope = buildEnvelope(
            { accounts: [null, { foo: 'bar' }] },
            RECOVERY_INDICES,
        )
        try {
            decryptBackupPayload(envelope, RECOVERY_INDICES)
            throw new Error('expected throw')
        } catch (e) {
            expect((e as SecureBackupImportError).reason).toBe(
                SecureBackupErrorReason.MalformedPayload,
            )
        }
    })

    it('rejects an inner ciphertext that decodes to bytes too short for a nonce', () => {
        // base64-js silently strips invalid chars, so `!!!` decodes to 0
        // bytes — the secretbox open then fails. Either MalformedEnvelope or
        // DecryptionFailed is fine; both mean "file is corrupted".
        try {
            decryptBackupPayload(
                {
                    version: '1.0',
                    suite: 'HMAC-SHA256:sodium_secretbox_easy',
                    ciphertext: '!!!not base64!!!',
                },
                RECOVERY_INDICES,
            )
            throw new Error('expected throw')
        } catch (e) {
            expect(e).toBeInstanceOf(SecureBackupImportError)
            expect([
                SecureBackupErrorReason.MalformedEnvelope,
                SecureBackupErrorReason.DecryptionFailed,
            ]).toContain((e as SecureBackupImportError).reason)
        }
    })

    it('round-trips through parseBackupEnvelope + decryptBackupPayload', () => {
        // Sanity that the full pipeline (envelope-from-file → decrypt) works
        // when wired together. We don't import parseBackupEnvelope here to
        // keep this test focused; the wire-up is exercised in
        // parse-backup-envelope.spec.
        const envelope = buildEnvelope(
            {
                accounts: [
                    {
                        address: ZERO_SEED_ADDRESS,
                        account_type: 'single',
                        private_key: encodeToBase64(new Uint8Array(64)),
                    },
                ],
            },
            RECOVERY_INDICES,
        )

        const result = decryptBackupPayload(envelope, RECOVERY_INDICES)
        // Confirm the inner ciphertext bytes were exactly 24 + 16 + 64-byte plaintext
        // wouldn't be useful here; just check it decoded successfully.
        expect(decodeFromBase64(envelope.ciphertext).length).toBeGreaterThan(24)
        expect(result.accounts[0].kind).toBe(SecureBackupAccountKind.Single)
    })
})
