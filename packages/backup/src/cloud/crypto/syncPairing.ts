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

import { hkdf } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import {
    openAesGcm,
    sealAesGcm,
    uniformIntBelow,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import {
    AppError,
    ErrorCategory,
    bytesEqual,
    concatBytes,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import nacl from 'tweetnacl'
import type { Argon2idConfig } from '../models'
import {
    isCanonicalArgon2idConfig,
    isDerivableSalt,
    isRecord,
    readArgon2idConfig,
} from './argon2idConfig'
import { ARGON2ID_CONFIG } from './constants'
import { serializeArgon2idConfig } from './serializeArgon2idConfig'
import {
    BACKUP_SYNC_QR_TYPE,
    BACKUP_SYNC_QR_VERSION,
    BackupSyncQrError,
    parseBackupSyncQr,
    serializeBackupSyncQr,
} from './syncQrPayload'

export const BACKUP_SYNC_CODE_LENGTH = 6

/** How many codes `BACKUP_SYNC_CODE_LENGTH` digits can spell. */
const CODE_SPACE = 1_000_000

const MAX_CHECK_ATTEMPTS = 3
const REPLY_KEY_LENGTH = 32

// Both devices have to build these bytes identically.
const PROTOCOL = `${BACKUP_SYNC_QR_TYPE}|${BACKUP_SYNC_QR_VERSION}`
const REPLY_KEY_INFO = `${BACKUP_SYNC_QR_TYPE}-reply|`

const encoder = new TextEncoder()

export type BackupSyncQrContents = {
    /** Space-separated backup phrase. */
    mnemonic: string
    /** Base64 salt from backup setup. */
    backupSalt: string
    /** The backup's master-key KDF. */
    argon2id: Argon2idConfig
}

/** A valid sync QR that doesn't belong to this attempt. */
export class BackupSyncQrWrongAttemptError extends BackupSyncQrError {
    constructor() {
        super('Sync QR belongs to another attempt')
        this.name = 'BackupSyncQrWrongAttemptError'
    }
}

export class BackupSyncPairingStateError extends AppError {
    constructor() {
        super('Backup sync step called out of order', {
            category: ErrorCategory.STORAGE,
        })
        this.name = 'BackupSyncPairingStateError'
    }
}

export type BackupSyncCheckResult = 'confirmed' | 'retry' | 'rejected'

export type BackupSyncSender = {
    /** QR contents carrying this session's public key. */
    offer: string
    /** Returns the code to show on this device. */
    receiveRequest: (raw: string) => string
    /** The third miss ends the session. */
    confirmCheckCode: (checkCode: string) => BackupSyncCheckResult
    /** Returns the reply QR contents. Works once. */
    sealReply: (params: { mnemonic: string; backupSalt: string }) => string
    dispose: () => void
}

export type BackupSyncReceiver = {
    /** QR contents carrying both public keys. */
    request: string
    /** Returns the check code to type on the other device. */
    enterCode: (code: string) => string
    openReply: (raw: string) => BackupSyncQrContents
    dispose: () => void
}

type PublicKeys = {
    senderKey: Uint8Array
    receiverKey: Uint8Array
}

const transcript = ({ senderKey, receiverKey }: PublicKeys): Uint8Array =>
    concatBytes(encoder.encode(`${PROTOCOL}|`), senderKey, receiverKey)

const replyAad = (): Uint8Array => encoder.encode(`${PROTOCOL}|reply`)

const toCode = (value: number): string =>
    String(value % CODE_SPACE).padStart(BACKUP_SYNC_CODE_LENGTH, '0')

export const deriveBackupSyncCheckCode = ({
    code,
    ...keys
}: PublicKeys & { code: string }): string => {
    const mac = hmac(sha256, encoder.encode(code), transcript(keys))
    return toCode(new DataView(mac.buffer, mac.byteOffset).getUint32(0))
}

/** The caller owns the returned key and must zero it. */
export const deriveBackupSyncReplyKey = ({
    secretKey,
    peerKey,
    code,
    ...keys
}: PublicKeys & {
    secretKey: Uint8Array
    peerKey: Uint8Array
    code: string
}): Uint8Array => {
    // tweetnacl rejects a Uint8Array from another realm, which jsdom hands out.
    const scalar = new Uint8Array(secretKey)
    let shared: Nullable<Uint8Array> = null
    try {
        shared = nacl.scalarMult(scalar, new Uint8Array(peerKey))
        // A low-order public key fixes the shared secret to zero.
        if (shared.every(byte => byte === 0)) {
            throw new BackupSyncQrError('Sync QR carries an unusable key')
        }
        return hkdf(
            sha256,
            shared,
            new Uint8Array(0),
            concatBytes(
                encoder.encode(REPLY_KEY_INFO),
                transcript(keys),
                encoder.encode(code),
            ),
            REPLY_KEY_LENGTH,
        )
    } finally {
        zeroBytes(scalar, shared)
    }
}

export const createBackupSyncSender = (): BackupSyncSender => {
    const { publicKey: senderKey, secretKey } = nacl.box.keyPair()
    let receiverKey: Nullable<Uint8Array> = null
    let code = ''
    let misses = 0
    let isConfirmed = false
    let isDisposed = false

    const dispose = (): void => {
        isDisposed = true
        zeroBytes(secretKey)
    }

    const assertLive = (): void => {
        if (isDisposed) throw new BackupSyncPairingStateError()
    }

    return {
        offer: serializeBackupSyncQr({ step: 'offer', senderKey }),

        receiveRequest: raw => {
            assertLive()
            const qr = parseBackupSyncQr(raw)
            if (qr.step !== 'request') {
                throw new BackupSyncQrError('Not a sync request QR')
            }
            if (!bytesEqual(qr.senderKey, senderKey)) {
                throw new BackupSyncQrWrongAttemptError()
            }
            // One key per session, or a second could be picked to fit the code.
            if (receiverKey) throw new BackupSyncPairingStateError()
            receiverKey = qr.receiverKey
            // Drawn only now that both keys are fixed, so neither can be
            // searched for one that fits it.
            code = toCode(uniformIntBelow(CODE_SPACE))
            return code
        },

        confirmCheckCode: checkCode => {
            assertLive()
            if (!receiverKey) throw new BackupSyncPairingStateError()
            const expected = deriveBackupSyncCheckCode({
                senderKey,
                receiverKey,
                code,
            })
            if (checkCode === expected) {
                isConfirmed = true
                return 'confirmed'
            }
            misses += 1
            if (misses < MAX_CHECK_ATTEMPTS) return 'retry'
            dispose()
            return 'rejected'
        },

        sealReply: ({ mnemonic, backupSalt }) => {
            assertLive()
            // Enforced here, not by the screen: the phrase is only ever sealed
            // for a key the user has confirmed.
            if (!receiverKey || !isConfirmed) {
                throw new BackupSyncPairingStateError()
            }
            let key: Nullable<Uint8Array> = null
            try {
                key = deriveBackupSyncReplyKey({
                    secretKey,
                    peerKey: receiverKey,
                    senderKey,
                    receiverKey,
                    code,
                })
                const payload = sealAesGcm(
                    JSON.stringify({
                        mnemonic,
                        salt: backupSalt,
                        argon2id: serializeArgon2idConfig(ARGON2ID_CONFIG),
                    }),
                    key,
                    replyAad(),
                )
                return serializeBackupSyncQr({ step: 'reply', payload })
            } finally {
                zeroBytes(key)
                dispose()
            }
        },

        dispose,
    }
}

const readContents = (plaintext: string): BackupSyncQrContents => {
    let opened: unknown
    try {
        opened = JSON.parse(plaintext)
    } catch {
        throw new BackupSyncQrError()
    }
    if (
        !isRecord(opened) ||
        typeof opened.mnemonic !== 'string' ||
        typeof opened.salt !== 'string' ||
        !isDerivableSalt(opened.salt)
    ) {
        throw new BackupSyncQrError()
    }
    // The master-key KDF is fixed cross-platform; any other parameters derive
    // a key that opens nothing.
    const argon2id = readArgon2idConfig(opened.argon2id)
    if (!argon2id || !isCanonicalArgon2idConfig(argon2id)) {
        throw new BackupSyncQrError(
            'Sync QR carries non-canonical backup parameters',
        )
    }
    return { mnemonic: opened.mnemonic, backupSalt: opened.salt, argon2id }
}

const openOwnReply = (payload: string, key: Uint8Array): string => {
    try {
        return openAesGcm(payload, key, replyAad())
    } catch {
        throw new BackupSyncQrWrongAttemptError()
    }
}

/** Throws `BackupSyncQrWrongAttemptError` for a sync QR that isn't an offer. */
export const createBackupSyncReceiver = (
    rawOffer: string,
): BackupSyncReceiver => {
    const offer = parseBackupSyncQr(rawOffer)
    if (offer.step !== 'offer') throw new BackupSyncQrWrongAttemptError()
    const { senderKey } = offer
    // A new pair for every offer, so one seen before is worth nothing here.
    const { publicKey: receiverKey, secretKey } = nacl.box.keyPair()
    let code: Nullable<string> = null
    let isDisposed = false

    const assertLive = (): void => {
        if (isDisposed) throw new BackupSyncPairingStateError()
    }

    return {
        request: serializeBackupSyncQr({
            step: 'request',
            senderKey,
            receiverKey,
        }),

        enterCode: entered => {
            assertLive()
            code = entered
            return deriveBackupSyncCheckCode({ senderKey, receiverKey, code })
        },

        openReply: raw => {
            assertLive()
            if (code === null) throw new BackupSyncPairingStateError()
            const qr = parseBackupSyncQr(raw)
            if (qr.step !== 'reply') {
                throw new BackupSyncQrError('Not a sync reply QR')
            }
            const key = deriveBackupSyncReplyKey({
                secretKey,
                peerKey: senderKey,
                senderKey,
                receiverKey,
                code,
            })
            try {
                return readContents(openOwnReply(qr.payload, key))
            } finally {
                zeroBytes(key)
            }
        },

        dispose: () => {
            isDisposed = true
            zeroBytes(secretKey)
        },
    }
}
