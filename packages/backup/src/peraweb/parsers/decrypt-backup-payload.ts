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

import { zeroBytes } from '@perawallet/wallet-core-kms'
import {
    decodeBoundedBase64,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { backupAdapterFor } from '../../chain-adapter'
import { secretboxOpenWithPrependedNonce } from '../../shared'
import { PeraWebImportError, PeraWebImportErrorReason } from '../errors'
import type {
    PeraWebBackupAccount,
    PeraWebBackupPayload,
    PeraWebBackupResponse,
} from '../models'

// Defence-in-depth cap on the encrypted content before decode/decrypt/parse.
// The decrypted plaintext never exceeds the ciphertext, so this also bounds the
// downstream JSON.parse. Generous relative to any real backup.
const MAX_PERAWEB_CIPHERTEXT_BYTES = 5 * 1024 * 1024

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isNonEmptyString = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0

const firstNonEmptyString = (...values: unknown[]): Nullable<string> =>
    values.find(isNonEmptyString) ?? null

/** A row that should have been an account and couldn't be read. */
type UnreadableRow = { declaredAddress: Nullable<string> }

const isAccount = (
    row: PeraWebBackupAccount | UnreadableRow,
): row is PeraWebBackupAccount => 'address' in row

/**
 * Normalise a raw account row from the decrypted JSON. Returns null for a row
 * that is left out on purpose, and an {@link UnreadableRow} for a broken one,
 * so one malformed account doesn't block recovery of the rest.
 */
const parseAccount = (
    raw: unknown,
    chainId: ChainId,
): Nullable<PeraWebBackupAccount | UnreadableRow> => {
    if (!isPlainObject(raw)) return null
    const {
        address,
        name,
        accountType,
        account_type,
        privateKey,
        private_key,
        metadata,
    } = raw

    // Field naming differs between legacy clients (camelCase vs snake_case).
    // Accept both so a backup from any producer round-trips.
    const accountTypeValue = firstNonEmptyString(accountType, account_type)
    const privateKeyValue = firstNonEmptyString(privateKey, private_key)
    const declaredAddress = firstNonEmptyString(address)

    if (!declaredAddress) return privateKeyValue ? { declaredAddress } : null
    // This format can't import a watched address.
    if (!privateKeyValue) {
        return accountTypeValue === 'watch' ? null : { declaredAddress }
    }

    const decodedPrivateKey = backupAdapterFor(chainId).decodePrivateKey(
        privateKeyValue,
        { allowCommaSeparated: true },
    )
    if (!decodedPrivateKey) return { declaredAddress }

    return {
        address: declaredAddress,
        name: isNonEmptyString(name) ? name : null,
        accountType: accountTypeValue,
        privateKey: decodedPrivateKey,
        metadata: isNonEmptyString(metadata) ? metadata : null,
    }
}

/**
 * Decrypt the `encrypted_content` blob returned from `GET /v1/backups/{id}/`
 * and decode it into a typed payload.
 *
 * Throws `PeraWebImportError` for every user-fixable failure so the UI can
 * map a single error type to localized copy. The raw API response is passed
 * in directly (rather than just the ciphertext) so this function owns the
 * "empty content" check.
 *
 * Secure-memory contract:
 *   - The decrypted `plaintext` buffer is zeroed in `finally`.
 *   - Per-account `privateKey` arrays in the returned payload survive until
 *     the caller (the flow store) wipes them on reset.
 *   - The base64 source strings inside the parsed JSON are immutable JS
 *     strings; we can't wipe them, but we drop our references promptly so
 *     they're eligible for GC after the import completes.
 */
export const decryptPeraWebBackupPayload = (
    response: PeraWebBackupResponse,
    encryptionKey: Uint8Array,
    chainId: ChainId,
): PeraWebBackupPayload => {
    if (!isNonEmptyString(response.encrypted_content)) {
        throw new PeraWebImportError(PeraWebImportErrorReason.EmptyContent)
    }

    let plaintext: Nullable<Uint8Array> = null
    try {
        let ciphertext: Uint8Array
        try {
            ciphertext = decodeBoundedBase64(
                response.encrypted_content,
                MAX_PERAWEB_CIPHERTEXT_BYTES,
                'pera-web encrypted content',
            )
        } catch {
            throw new PeraWebImportError(
                PeraWebImportErrorReason.MalformedPayload,
            )
        }

        plaintext = secretboxOpenWithPrependedNonce(ciphertext, encryptionKey)
        if (!plaintext) {
            throw new PeraWebImportError(
                PeraWebImportErrorReason.DecryptionFailed,
            )
        }

        let parsed: unknown
        try {
            parsed = JSON.parse(new TextDecoder().decode(plaintext))
        } catch {
            throw new PeraWebImportError(
                PeraWebImportErrorReason.MalformedPayload,
            )
        }

        // The decrypted payload is either a bare array of accounts (Android
        // `BackupTransferAccountElement[]`) or an object with an `accounts`
        // field. Accept both so the parser handles either producer.
        let rows: unknown[]
        if (Array.isArray(parsed)) {
            rows = parsed
        } else if (isPlainObject(parsed) && Array.isArray(parsed.accounts)) {
            rows = parsed.accounts
        } else {
            throw new PeraWebImportError(
                PeraWebImportErrorReason.MalformedPayload,
            )
        }

        const parsedRows = rows.flatMap(row => parseAccount(row, chainId) ?? [])
        const accounts = parsedRows.filter(isAccount)
        const listed = new Set<Nullable<string>>(accounts.map(a => a.address))
        const unreadableAccountCount = parsedRows.filter(
            row => !isAccount(row) && !listed.has(row.declaredAddress),
        ).length

        if (accounts.length === 0 && unreadableAccountCount === 0) {
            throw new PeraWebImportError(
                PeraWebImportErrorReason.MalformedPayload,
            )
        }

        return { accounts, unreadableAccountCount }
    } finally {
        zeroBytes(plaintext)
    }
}
