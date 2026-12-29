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

import { encodeToBase64 } from '@perawallet/wallet-core-shared'
import {
    BACKUP_SYNC_QR_TYPE,
    BACKUP_SYNC_QR_VERSION,
    BackupSyncQrError,
    BackupSyncQrOutdatedVersionError,
    BackupSyncQrUnsupportedVersionError,
    parseBackupSyncQr,
    serializeBackupSyncQr,
    type BackupSyncQr,
} from '../syncQrPayload'

const SENDER_KEY = new Uint8Array(32).fill(3)
const RECEIVER_KEY = new Uint8Array(32).fill(4)

const STEPS: [string, BackupSyncQr][] = [
    ['offer', { step: 'offer', senderKey: SENDER_KEY }],
    [
        'request',
        { step: 'request', senderKey: SENDER_KEY, receiverKey: RECEIVER_KEY },
    ],
    ['reply', { step: 'reply', payload: 'c2VhbGVk' }],
]

const envelope = (fields: Record<string, unknown>): string =>
    JSON.stringify({
        v: 2,
        t: 'backup-sync',
        step: 'offer',
        sender: encodeToBase64(SENDER_KEY),
        payload: '',
        kdf: { salt: '' },
        ...fields,
    })

describe('backup sync QR payload', () => {
    test('is version 2 of the backup-sync envelope', () => {
        expect(BACKUP_SYNC_QR_TYPE).toBe('backup-sync')
        expect(BACKUP_SYNC_QR_VERSION).toBe(2)
    })

    test.each(STEPS)('round trips the %s step', (_, qr) => {
        expect(parseBackupSyncQr(serializeBackupSyncQr(qr))).toEqual(qr)
    })

    // Released apps check these two fields before the version, and without
    // them they never ask to be updated.
    test.each(STEPS)(
        'writes a string payload and kdf salt on the %s step',
        (_, qr) => {
            const written = JSON.parse(serializeBackupSyncQr(qr))

            expect(typeof written.payload).toBe('string')
            expect(typeof written.kdf.salt).toBe('string')
        },
    )

    test('writes the keys in standard base64', () => {
        const written = JSON.parse(
            serializeBackupSyncQr({
                step: 'request',
                senderKey: SENDER_KEY,
                receiverKey: RECEIVER_KEY,
            }),
        )

        expect(written).toEqual({
            v: 2,
            t: 'backup-sync',
            step: 'request',
            sender: encodeToBase64(SENDER_KEY),
            receiver: encodeToBase64(RECEIVER_KEY),
            payload: '',
            kdf: { salt: '' },
        })
    })

    test('names a version 1 QR as outdated', () => {
        const released = JSON.stringify({
            v: 1,
            t: 'backup-sync',
            kdf: {
                salt: 'q311Z4ReDNWpMVuH8XdvSw==',
                time_cost: 3,
                memory_cost: 256,
                parallelism: 1,
                output_length: 32,
            },
            payload: 'c2VhbGVk',
        })

        expect(() => parseBackupSyncQr(released)).toThrow(
            BackupSyncQrOutdatedVersionError,
        )
    })

    test.each([
        [1, BackupSyncQrOutdatedVersionError],
        [3, BackupSyncQrUnsupportedVersionError],
    ])('judges version %d before anything else', (version, errorClass) => {
        const bare = JSON.stringify({ v: version, t: 'backup-sync' })

        expect(() => parseBackupSyncQr(bare)).toThrow(errorClass)
    })

    test.each([
        ['text that is not JSON', 'not json'],
        ['a JSON array', '[]'],
        ['another type', envelope({ t: 'backup-restore-helper' })],
        ['a missing version', envelope({ v: undefined })],
        ['a string version', envelope({ v: '2' })],
        ['an unknown step', envelope({ step: 'other' })],
        ['a missing payload', envelope({ payload: undefined })],
        ['a missing kdf', envelope({ kdf: undefined })],
        ['a missing key', envelope({ sender: undefined })],
        ['a key that is not base64', envelope({ sender: '!'.repeat(44) })],
        [
            'a 31-byte key',
            envelope({ sender: encodeToBase64(new Uint8Array(31).fill(1)) }),
        ],
        ['a request without a receiver key', envelope({ step: 'request' })],
        ['an empty reply', envelope({ step: 'reply' })],
    ])('rejects %s', (_, raw) => {
        const parse = () => parseBackupSyncQr(raw)

        expect(parse).toThrow(BackupSyncQrError)
        expect(parse).not.toThrow(BackupSyncQrOutdatedVersionError)
        expect(parse).not.toThrow(BackupSyncQrUnsupportedVersionError)
    })
})
