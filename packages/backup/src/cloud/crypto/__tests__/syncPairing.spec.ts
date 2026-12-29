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

import nacl from 'tweetnacl'
import { openAesGcm, sealAesGcm } from '@perawallet/wallet-core-kms'
import {
    bytesToHex,
    decodeFromBase64,
    encodeToBase64,
    hexToBytes,
} from '@perawallet/wallet-core-shared'
import { ARGON2ID_CONFIG } from '../constants'
import {
    BACKUP_SYNC_CODE_LENGTH,
    BackupSyncPairingStateError,
    BackupSyncQrWrongAttemptError,
    createBackupSyncReceiver,
    createBackupSyncSender,
    deriveBackupSyncCheckCode,
    deriveBackupSyncReplyKey,
} from '../syncPairing'
import {
    BackupSyncQrError,
    BackupSyncQrOutdatedVersionError,
    parseBackupSyncQr,
    serializeBackupSyncQr,
} from '../syncQrPayload'

const { drawMock } = vi.hoisted(() => ({ drawMock: vi.fn() }))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-kms')>()
    drawMock.mockImplementation(actual.uniformIntBelow)
    return { ...actual, uniformIntBelow: drawMock }
})

const MNEMONIC =
    'abandon ability able about above absent absorb abstract absurd abuse access accident'
const BACKUP_SALT = 'c2FsdHktc2FsdC0xNi1ieXRlcw=='
const CONTENTS = { mnemonic: MNEMONIC, backupSalt: BACKUP_SALT }
const REPLY_AAD = new TextEncoder().encode('backup-sync|2|reply')

const SERIALIZED_CONFIG = {
    time_cost: ARGON2ID_CONFIG.timeCost,
    memory_cost: ARGON2ID_CONFIG.memoryCost,
    parallelism: ARGON2ID_CONFIG.parallelism,
    output_length: ARGON2ID_CONFIG.outputLength,
}

const fixedPair = (fill: number) =>
    nacl.box.keyPair.fromSecretKey(new Uint8Array(32).fill(fill))

const keysOf = (request: string) => {
    const qr = parseBackupSyncQr(request)
    if (qr.step !== 'request') throw new Error('not a request')
    return qr
}

const wrongCodeFor = (checkCode: string): string =>
    String((Number(checkCode) + 1) % 1_000_000).padStart(6, '0')

/** Runs the exchange up to the check code the new device shows. */
const pair = () => {
    const sender = createBackupSyncSender()
    const receiver = createBackupSyncReceiver(sender.offer)
    const code = sender.receiveRequest(receiver.request)
    const checkCode = receiver.enterCode(code)
    return { sender, receiver, code, checkCode }
}

const confirmedPair = () => {
    const session = pair()
    session.sender.confirmCheckCode(session.checkCode)
    return session
}

describe('backup sync pairing', () => {
    afterEach(() => {
        vi.restoreAllMocks()
    })

    test('hands the new device the same contents the old one sealed', () => {
        const { sender, receiver, code, checkCode } = pair()

        expect(code).toMatch(/^\d{6}$/)
        expect(checkCode).toMatch(/^\d{6}$/)
        expect(BACKUP_SYNC_CODE_LENGTH).toBe(6)
        expect(sender.confirmCheckCode(checkCode)).toBe('confirmed')
        expect(receiver.openReply(sender.sealReply(CONTENTS))).toEqual({
            ...CONTENTS,
            argon2id: ARGON2ID_CONFIG,
        })
    })

    describe('wire format', () => {
        const senderPair = fixedPair(1)
        const receiverPair = fixedPair(2)
        const REPLY_KEY =
            '2b234ebe89818c199bf98d5625bc1cf150ad937508cf90dfee5731379c79e72e'

        test.each([
            ['the sender', senderPair, receiverPair],
            ['the receiver', receiverPair, senderPair],
        ])('derives the fixed reply key on %s', (_, own, peer) => {
            const key = deriveBackupSyncReplyKey({
                secretKey: own.secretKey,
                peerKey: peer.publicKey,
                senderKey: senderPair.publicKey,
                receiverKey: receiverPair.publicKey,
                code: '123456',
            })

            expect(bytesToHex(key)).toBe(REPLY_KEY)
        })

        test('derives the fixed check code', () => {
            expect(
                deriveBackupSyncCheckCode({
                    senderKey: senderPair.publicKey,
                    receiverKey: receiverPair.publicKey,
                    code: '123456',
                }),
            ).toBe('821246')
        })

        test('seals the backup under that key and the reply tag', () => {
            vi.spyOn(nacl.box, 'keyPair')
                .mockReturnValueOnce(fixedPair(1))
                .mockReturnValueOnce(fixedPair(2))
            drawMock.mockReturnValueOnce(123456)

            const { sender, code, checkCode } = confirmedPair()
            const reply = parseBackupSyncQr(sender.sealReply(CONTENTS))

            expect(code).toBe('123456')
            expect(checkCode).toBe('821246')
            if (reply.step !== 'reply') throw new Error('not a reply')
            expect(
                JSON.parse(
                    openAesGcm(
                        reply.payload,
                        hexToBytes(REPLY_KEY),
                        REPLY_AAD,
                    ),
                ),
            ).toEqual({
                mnemonic: MNEMONIC,
                salt: BACKUP_SALT,
                argon2id: SERIALIZED_CONFIG,
            })
        })
    })

    describe('sender', () => {
        test('draws the code only once it has accepted a key', () => {
            drawMock.mockClear()
            const sender = createBackupSyncSender()
            const other = createBackupSyncSender()
            const stray = createBackupSyncReceiver(other.offer)

            expect(() => sender.receiveRequest(stray.request)).toThrow(
                BackupSyncQrWrongAttemptError,
            )
            expect(drawMock).not.toHaveBeenCalled()

            sender.receiveRequest(
                createBackupSyncReceiver(sender.offer).request,
            )
            expect(drawMock).toHaveBeenCalledTimes(1)
        })

        test('accepts one key only', () => {
            const { sender, checkCode } = pair()
            const second = createBackupSyncReceiver(sender.offer)
            drawMock.mockClear()

            expect(() => sender.receiveRequest(second.request)).toThrow(
                BackupSyncPairingStateError,
            )
            expect(drawMock).not.toHaveBeenCalled()
            expect(sender.confirmCheckCode(checkCode)).toBe('confirmed')
        })

        test.each([
            ['its own offer', (offer: string) => offer, BackupSyncQrError],
            ['junk', () => 'junk', BackupSyncQrError],
            [
                'a version 1 QR',
                () => JSON.stringify({ v: 1, t: 'backup-sync' }),
                BackupSyncQrOutdatedVersionError,
            ],
        ])(
            'keeps the session open after scanning %s',
            (_, scanned, errorClass) => {
                const sender = createBackupSyncSender()

                expect(() =>
                    sender.receiveRequest(scanned(sender.offer)),
                ).toThrow(errorClass)

                expect(
                    sender.receiveRequest(
                        createBackupSyncReceiver(sender.offer).request,
                    ),
                ).toMatch(/^\d{6}$/)
            },
        )

        test.each(['confirmCheckCode', 'sealReply'] as const)(
            'refuses %s before a request',
            step => {
                const sender = createBackupSyncSender()

                expect(() =>
                    step === 'sealReply'
                        ? sender.sealReply(CONTENTS)
                        : sender.confirmCheckCode('000000'),
                ).toThrow(BackupSyncPairingStateError)
            },
        )

        test('refuses to seal before the check code has matched', () => {
            const { sender, checkCode } = pair()

            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
            sender.confirmCheckCode(wrongCodeFor(checkCode))
            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
        })

        test('lets a mistyped check code be entered again', () => {
            const { sender, receiver, checkCode } = pair()

            expect(sender.confirmCheckCode(wrongCodeFor(checkCode))).toBe(
                'retry',
            )
            expect(sender.confirmCheckCode(checkCode)).toBe('confirmed')
            expect(
                receiver.openReply(sender.sealReply(CONTENTS)).mnemonic,
            ).toBe(MNEMONIC)
        })

        test('ends the session on the third wrong check code', () => {
            const keyPair = fixedPair(5)
            vi.spyOn(nacl.box, 'keyPair').mockReturnValueOnce(keyPair)
            const { sender, receiver, checkCode } = pair()
            const wrong = wrongCodeFor(checkCode)

            expect(sender.confirmCheckCode(wrong)).toBe('retry')
            expect(sender.confirmCheckCode(wrong)).toBe('retry')
            expect(sender.confirmCheckCode(wrong)).toBe('rejected')

            expect(keyPair.secretKey.every(byte => byte === 0)).toBe(true)
            expect(() => sender.confirmCheckCode(checkCode)).toThrow(
                BackupSyncPairingStateError,
            )
            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
            expect(() => sender.receiveRequest(receiver.request)).toThrow(
                BackupSyncPairingStateError,
            )
        })

        test('seals once and drops its private key', () => {
            const keyPair = fixedPair(5)
            vi.spyOn(nacl.box, 'keyPair').mockReturnValueOnce(keyPair)
            const { sender } = confirmedPair()

            sender.sealReply(CONTENTS)

            expect(keyPair.secretKey.every(byte => byte === 0)).toBe(true)
            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
        })

        test('drops its private key on dispose', () => {
            const keyPair = fixedPair(5)
            vi.spyOn(nacl.box, 'keyPair').mockReturnValueOnce(keyPair)
            const sender = createBackupSyncSender()

            sender.dispose()

            expect(keyPair.secretKey.every(byte => byte === 0)).toBe(true)
        })

        test('wipes the shared secret once the reply key is derived', () => {
            const { sender } = confirmedPair()
            const scalarMult = nacl.scalarMult
            const shared: Uint8Array[] = []
            vi.spyOn(nacl, 'scalarMult').mockImplementation((n, p) => {
                const result = scalarMult(n, p)
                shared.push(result)
                return result
            })

            sender.sealReply(CONTENTS)

            expect(shared).toHaveLength(1)
            expect(shared[0]!.every(byte => byte === 0)).toBe(true)
        })
    })

    describe('a swapped key', () => {
        test('in the request leaves the check codes apart', () => {
            const sender = createBackupSyncSender()
            const receiver = createBackupSyncReceiver(sender.offer)
            const intruder = createBackupSyncReceiver(sender.offer)
            const code = sender.receiveRequest(intruder.request)

            expect(sender.confirmCheckCode(receiver.enterCode(code))).toBe(
                'retry',
            )
            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
        })

        test('in the offer leaves the check codes apart', () => {
            const sender = createBackupSyncSender()
            const intruder = createBackupSyncSender()
            const receiver = createBackupSyncReceiver(intruder.offer)
            const offered = parseBackupSyncQr(sender.offer)
            if (offered.step !== 'offer') throw new Error('not an offer')
            const code = sender.receiveRequest(
                serializeBackupSyncQr({
                    step: 'request',
                    senderKey: offered.senderKey,
                    receiverKey: keysOf(receiver.request).receiverKey,
                }),
            )

            expect(sender.confirmCheckCode(receiver.enterCode(code))).toBe(
                'retry',
            )
            expect(() => sender.sealReply(CONTENTS)).toThrow(
                BackupSyncPairingStateError,
            )
        })
    })

    describe('receiver', () => {
        test('uses a new key pair for every offer it scans', () => {
            const sender = createBackupSyncSender()

            const first = createBackupSyncReceiver(sender.offer)
            const second = createBackupSyncReceiver(sender.offer)

            expect(keysOf(first.request).receiverKey).not.toEqual(
                keysOf(second.request).receiverKey,
            )
        })

        test('shares no key between two sessions', () => {
            const first = keysOf(
                createBackupSyncReceiver(createBackupSyncSender().offer)
                    .request,
            )
            const second = keysOf(
                createBackupSyncReceiver(createBackupSyncSender().offer)
                    .request,
            )

            expect(first.senderKey).not.toEqual(second.senderKey)
            expect(first.receiverKey).not.toEqual(second.receiverKey)
        })

        test.each(['request', 'reply'])(
            'refuses to start from a %s QR',
            step => {
                const { sender, receiver } = confirmedPair()
                const scanned =
                    step === 'request'
                        ? receiver.request
                        : sender.sealReply(CONTENTS)

                expect(() => createBackupSyncReceiver(scanned)).toThrow(
                    BackupSyncQrWrongAttemptError,
                )
            },
        )

        test('opens nothing before the code has been entered', () => {
            const sender = createBackupSyncSender()
            const receiver = createBackupSyncReceiver(sender.offer)

            expect(() => receiver.openReply('junk')).toThrow(
                BackupSyncPairingStateError,
            )
        })

        test('opens the same reply again', () => {
            const { sender, receiver } = confirmedPair()
            const reply = sender.sealReply(CONTENTS)

            receiver.openReply(reply)

            expect(receiver.openReply(reply).mnemonic).toBe(MNEMONIC)
        })

        test('refuses a QR that is not a reply', () => {
            const { sender, receiver } = pair()

            expect(() => receiver.openReply(sender.offer)).toThrow(
                BackupSyncQrError,
            )
        })

        const sealedBy = (
            secretKey: Uint8Array,
            request: string,
            code: string,
            contents: Record<string, unknown>,
        ): string => {
            const { senderKey, receiverKey } = keysOf(request)
            const key = deriveBackupSyncReplyKey({
                secretKey,
                peerKey: receiverKey,
                senderKey,
                receiverKey,
                code,
            })
            return serializeBackupSyncQr({
                step: 'reply',
                payload: sealAesGcm(JSON.stringify(contents), key, REPLY_AAD),
            })
        }

        const VALID_INNER = {
            mnemonic: MNEMONIC,
            salt: BACKUP_SALT,
            argon2id: SERIALIZED_CONFIG,
        }

        test('rejects a reply sealed by another key, even with the right code', () => {
            const { receiver, code } = pair()

            expect(() =>
                receiver.openReply(
                    sealedBy(
                        fixedPair(9).secretKey,
                        receiver.request,
                        code,
                        VALID_INNER,
                    ),
                ),
            ).toThrow(BackupSyncQrWrongAttemptError)
        })

        test('rejects a tampered reply', () => {
            const { sender, receiver } = confirmedPair()
            const parsed = JSON.parse(sender.sealReply(CONTENTS))
            const raw = decodeFromBase64(parsed.payload)
            raw[20]! ^= 0x01

            expect(() =>
                receiver.openReply(
                    JSON.stringify({
                        ...parsed,
                        payload: encodeToBase64(raw),
                    }),
                ),
            ).toThrow(BackupSyncQrWrongAttemptError)
        })

        test.each([
            ['a missing phrase', { mnemonic: undefined }],
            ['a salt that is not base64', { salt: '!!!' }],
            ['a salt too short to derive with', { salt: 'AAAA' }],
            ['missing parameters', { argon2id: undefined }],
            [
                'parameters other than the canonical ones',
                { argon2id: { ...SERIALIZED_CONFIG, memory_cost: 1 } },
            ],
        ])('rejects genuine contents with %s', (_, override) => {
            const senderPair = fixedPair(7)
            vi.spyOn(nacl.box, 'keyPair').mockReturnValueOnce(fixedPair(7))
            const { receiver, code } = pair()

            expect(() =>
                receiver.openReply(
                    sealedBy(senderPair.secretKey, receiver.request, code, {
                        ...VALID_INNER,
                        ...override,
                    }),
                ),
            ).toThrow(BackupSyncQrError)
        })

        test('drops its private key on dispose', () => {
            const keyPair = fixedPair(6)
            vi.spyOn(nacl.box, 'keyPair')
                .mockReturnValueOnce(fixedPair(5))
                .mockReturnValueOnce(keyPair)
            const { sender, receiver } = confirmedPair()
            const reply = sender.sealReply(CONTENTS)

            receiver.dispose()

            expect(keyPair.secretKey.every(byte => byte === 0)).toBe(true)
            expect(() => receiver.openReply(reply)).toThrow(
                BackupSyncPairingStateError,
            )
            expect(() => receiver.enterCode('123456')).toThrow(
                BackupSyncPairingStateError,
            )
        })
    })

    describe('a public key that fixes the shared secret', () => {
        const ZERO_KEY = new Uint8Array(32)

        test('is refused when deriving the reply key', () => {
            expect(() =>
                deriveBackupSyncReplyKey({
                    secretKey: fixedPair(1).secretKey,
                    peerKey: ZERO_KEY,
                    senderKey: fixedPair(1).publicKey,
                    receiverKey: ZERO_KEY,
                    code: '123456',
                }),
            ).toThrow(BackupSyncQrError)
        })

        test('gets no reply from the sender', () => {
            const sender = createBackupSyncSender()
            const { senderKey } = keysOf(
                createBackupSyncReceiver(sender.offer).request,
            )
            const code = sender.receiveRequest(
                serializeBackupSyncQr({
                    step: 'request',
                    senderKey,
                    receiverKey: ZERO_KEY,
                }),
            )
            sender.confirmCheckCode(
                deriveBackupSyncCheckCode({
                    senderKey,
                    receiverKey: ZERO_KEY,
                    code,
                }),
            )

            expect(() => sender.sealReply(CONTENTS)).toThrow(BackupSyncQrError)
        })
    })

    test('shows nothing that contains the phrase or the salt', () => {
        const { sender, receiver, code, checkCode } = confirmedPair()

        const shown = [
            sender.offer,
            receiver.request,
            sender.sealReply(CONTENTS),
            code,
            checkCode,
        ].join('\n')

        for (const secret of [...MNEMONIC.split(' '), BACKUP_SALT]) {
            expect(shown).not.toContain(secret)
        }
    })
})
