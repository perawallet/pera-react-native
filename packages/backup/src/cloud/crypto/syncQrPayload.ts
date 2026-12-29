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

import {
    AppError,
    ErrorCategory,
    encodeToBase64,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    decodeBase64Salt,
    isPositiveInteger,
    isRecord,
} from './argon2idConfig'

export const BACKUP_SYNC_QR_TYPE = 'backup-sync'
export const BACKUP_SYNC_QR_VERSION = 2

const PUBLIC_KEY_LENGTH = 32

export class BackupSyncQrError extends AppError {
    constructor(message = 'Failed to read the sync QR payload') {
        super(message, { category: ErrorCategory.STORAGE })
        this.name = 'BackupSyncQrError'
    }
}

/** Raised when the envelope was written by a newer app than this one. */
export class BackupSyncQrUnsupportedVersionError extends BackupSyncQrError {
    constructor(readonly version: number) {
        super(`Sync QR version ${version} needs a newer app`)
        this.name = 'BackupSyncQrUnsupportedVersionError'
    }
}

/** Raised when the envelope was written by an older app than this one. */
export class BackupSyncQrOutdatedVersionError extends BackupSyncQrError {
    constructor(readonly version: number) {
        super(`Sync QR version ${version} comes from an outdated app`)
        this.name = 'BackupSyncQrOutdatedVersionError'
    }
}

/** Keys are raw 32-byte X25519 public keys; `payload` is base64. */
export type BackupSyncQr =
    | { step: 'offer'; senderKey: Uint8Array }
    | { step: 'request'; senderKey: Uint8Array; receiverKey: Uint8Array }
    | { step: 'reply'; payload: string }

export const serializeBackupSyncQr = (qr: BackupSyncQr): string =>
    JSON.stringify({
        v: BACKUP_SYNC_QR_VERSION,
        t: BACKUP_SYNC_QR_TYPE,
        step: qr.step,
        ...(qr.step !== 'reply' && { sender: encodeToBase64(qr.senderKey) }),
        ...(qr.step === 'request' && {
            receiver: encodeToBase64(qr.receiverKey),
        }),
        // Released apps check `payload` and `kdf.salt` before the version, and
        // without them report a foreign QR instead of asking to be updated.
        payload: qr.step === 'reply' ? qr.payload : '',
        kdf: { salt: '' },
    })

const notASyncQr = (): BackupSyncQrError =>
    new BackupSyncQrError('Not a sync QR payload')

const parseJson = (raw: string): unknown => {
    try {
        return JSON.parse(raw)
    } catch {
        throw notASyncQr()
    }
}

const readKey = (value: unknown): Uint8Array => {
    const key: Nullable<Uint8Array> =
        typeof value === 'string' ? decodeBase64Salt(value) : null
    if (key?.length !== PUBLIC_KEY_LENGTH) throw notASyncQr()
    return key
}

/**
 * Throws `BackupSyncQrOutdatedVersionError` or
 * `BackupSyncQrUnsupportedVersionError` for another version's envelope, and
 * `BackupSyncQrError` for anything else that isn't a sync QR.
 */
export const parseBackupSyncQr = (raw: string): BackupSyncQr => {
    const parsed = parseJson(raw)
    if (
        !isRecord(parsed) ||
        parsed.t !== BACKUP_SYNC_QR_TYPE ||
        !isPositiveInteger(parsed.v)
    ) {
        throw notASyncQr()
    }
    if (parsed.v < BACKUP_SYNC_QR_VERSION) {
        throw new BackupSyncQrOutdatedVersionError(parsed.v)
    }
    if (parsed.v > BACKUP_SYNC_QR_VERSION) {
        throw new BackupSyncQrUnsupportedVersionError(parsed.v)
    }

    const { step, payload, kdf } = parsed
    if (
        typeof payload !== 'string' ||
        !isRecord(kdf) ||
        typeof kdf.salt !== 'string'
    ) {
        throw notASyncQr()
    }
    if (step === 'offer') {
        return { step, senderKey: readKey(parsed.sender) }
    }
    if (step === 'request') {
        return {
            step,
            senderKey: readKey(parsed.sender),
            receiverKey: readKey(parsed.receiver),
        }
    }
    if (step === 'reply' && payload) {
        return { step, payload }
    }
    throw notASyncQr()
}
