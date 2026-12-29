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

import { createCipheriv, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import {
    SealedRecordError,
    masterKeyOf,
    openSealed,
    readKeystoreRecords,
    readSnapshotRecords,
} from '../keystoreRecords'

const masterKey = Uint8Array.from(randomBytes(32))

const seal = (plaintext: string, key: Uint8Array = masterKey) => {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    const body = Buffer.concat([
        cipher.update(plaintext, 'utf8'),
        cipher.final(),
    ])
    return { iv, body, tag: cipher.getAuthTag() }
}

const sealCurrent = (plaintext: string): string => {
    const { iv, body, tag } = seal(plaintext)
    return JSON.stringify({
        iv: iv.toString('base64'),
        content: Buffer.concat([body, tag]).toString('base64'),
    })
}

const sealLegacy = (plaintext: string): string => {
    const { iv, body, tag } = seal(plaintext)
    return JSON.stringify({
        iv: iv.toString('base64'),
        tag: tag.toString('base64'),
        content: body.toString('base64'),
    })
}

describe('keystoreRecords', () => {
    // A boot opens the store before any key exists to seal in it.
    it('has no records in an empty store with no master key', () => {
        expect(
            readSnapshotRecords({ mmkv: { keystore: {} }, keychain: {} }),
        ).toEqual([])
    })

    it('reads the master key from the app-secret Keychain entry', () => {
        const key = masterKeyOf({
            'app-secret': {
                username: 'master',
                password: 'abcd',
                options: {},
            },
        })

        expect(Array.from(key)).toEqual([0xab, 0xcd])
    })

    it('opens the current envelope and the legacy one with a separate tag', () => {
        expect(openSealed(masterKey, sealCurrent('current'))).toBe('current')
        expect(openSealed(masterKey, sealLegacy('legacy'))).toBe('legacy')
    })

    it('throws a SealedRecordError under the wrong master key', () => {
        const other = Uint8Array.from(randomBytes(32))

        expect(() => openSealed(other, sealCurrent('secret'))).toThrow(
            SealedRecordError,
        )
    })

    it('reads split, flat and legacy records out of one instance', () => {
        const secret = Buffer.from([1, 2, 3, 4])
        const instance = {
            'k/split': JSON.stringify({
                id: 'split',
                type: 'hd-derived-ed25519',
                publicKey: { $u8: Buffer.from([9]).toString('base64') },
                metadata: { parentKeyId: 'root' },
            }),
            'm/split': sealCurrent(secret.toString('base64')),
            flat: sealCurrent(
                JSON.stringify({
                    id: 'flat',
                    type: 'hd-derived-p256',
                    privateKey: { $u8: secret.toString('base64') },
                    metadata: { parentKeyId: 'root' },
                }),
            ),
            legacy: sealLegacy(
                JSON.stringify({ id: 'legacy', type: 'ed25519', metadata: {} }),
            ),
            unrelated: 'not an envelope',
        }

        const records = readKeystoreRecords(instance, masterKey)

        expect(records.map(record => [record.id, record.layout])).toEqual([
            ['split', 'split'],
            ['flat', 'flat'],
            ['legacy', 'flat'],
        ])
        expect(records[0]?.metadata).toEqual({ parentKeyId: 'root' })
        expect(Array.from(records[0]?.secret ?? [])).toEqual([1, 2, 3, 4])
        expect(Array.from(records[1]?.secret ?? [])).toEqual([1, 2, 3, 4])
        expect(records[2]?.secret).toBeUndefined()
    })
})
