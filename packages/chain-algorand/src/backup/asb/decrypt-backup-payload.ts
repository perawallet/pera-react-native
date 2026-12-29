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
import { isValidAlgorandAddress } from '../../blockchain/utils/addresses'
import { algo25AddressOfKey, decodePrivateKeyBytes } from '../decode-key-bytes'
import { backupIndicesToKey, generateBackupCipherKey } from './asb-crypto'
import {
    SecureBackupAccountKind,
    SecureBackupErrorReason,
    SecureBackupImportError,
    secretboxOpenWithPrependedNonce,
    type SecureBackupAccount,
    type SecureBackupEnvelope,
    type SecureBackupPayload,
} from '@perawallet/wallet-core-backup'

// Defence-in-depth cap on the encrypted payload before decode/decrypt/parse.
// The decrypted plaintext is never larger than the ciphertext, so this also
// bounds the downstream JSON.parse. Generous relative to any real backup.
const MAX_ASB_CIPHERTEXT_BYTES = 5 * 1024 * 1024

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

const isString = (value: unknown): value is string => typeof value === 'string'

const isNonEmptyString = (value: unknown): value is string =>
    isString(value) && value.length > 0

const ACCOUNT_KIND_VALUES: readonly SecureBackupAccountKind[] = [
    SecureBackupAccountKind.Single,
    SecureBackupAccountKind.Watch,
]

const isSecureBackupAccountKind = (
    value: unknown,
): value is SecureBackupAccountKind =>
    ACCOUNT_KIND_VALUES.includes(value as SecureBackupAccountKind)

type ParsedAccount = {
    account: SecureBackupAccount
    /** The row's key derives another address than the one it declares. */
    isRebound: boolean
}

/** A row that should have been an account and couldn't be read. */
type UnreadableRow = { declaredAddress: Nullable<string> }

const isParsedAccount = (
    row: ParsedAccount | UnreadableRow,
): row is ParsedAccount => 'account' in row

/** Null for a row that is left out on purpose. */
const parseAccount = (
    raw: unknown,
): Nullable<ParsedAccount | UnreadableRow> => {
    if (!isPlainObject(raw)) return null

    const { address, account_type, name, private_key } = raw
    const declaredAddress = isNonEmptyString(address) ? address : null
    if (!declaredAddress && !isNonEmptyString(private_key)) return null
    // A type this format doesn't carry, as opposed to a missing one.
    if (
        isNonEmptyString(account_type) &&
        !isSecureBackupAccountKind(account_type)
    ) {
        return null
    }

    const unreadable = { declaredAddress }
    if (!declaredAddress || !isSecureBackupAccountKind(account_type)) {
        return unreadable
    }

    let privateKey: Nullable<Uint8Array> = null
    let keyAddress = declaredAddress
    if (account_type === SecureBackupAccountKind.Single) {
        if (!isNonEmptyString(private_key)) return unreadable
        // ARC-35 always emits base64; we don't pass
        // `allowCommaSeparated: true` since that legacy format was
        // Pera-Web-specific.
        const decoded = decodePrivateKeyBytes(private_key)
        if (!decoded) return unreadable
        try {
            keyAddress = algo25AddressOfKey(decoded)
            privateKey = decoded.slice()
        } finally {
            zeroBytes(decoded)
        }
    } else if (!isValidAlgorandAddress(declaredAddress)) {
        return unreadable
    }

    // A legacy Android rekeyed account kept its auth key under the rekeyed
    // address. The selection screen shows `address`, so such a row is listed
    // as the account its key imports, without the name it declared.
    const isRebound = keyAddress !== declaredAddress
    return {
        account: {
            address: keyAddress,
            name: !isRebound && isNonEmptyString(name) ? name : null,
            kind: account_type,
            privateKey,
        },
        isRebound,
    }
}

/** A rebound row whose key another row already lists is dropped. */
const withoutDuplicateRebounds = (
    parsed: readonly ParsedAccount[],
): SecureBackupAccount[] => {
    const listed = new Set(
        parsed.filter(p => !p.isRebound).map(p => p.account.address),
    )
    return parsed.flatMap(({ account, isRebound }) => {
        if (!isRebound) return [account]
        if (listed.has(account.address)) {
            zeroBytes(account.privateKey)
            return []
        }
        listed.add(account.address)
        return [account]
    })
}

/**
 * Decrypt + decode an ARC-35 backup payload using the user's 12-word recovery
 * phrase. Throws `SecureBackupImportError` for every user-fixable failure mode
 * so the UI can map a single error type to localized copy.
 *
 * A broken row is left out so it doesn't block recovery of the rest of the
 * wallet, and counted in `unreadableAccountCount`. `MalformedPayload` only when
 * there is neither an account nor a count.
 *
 * Secure-memory contract:
 *   - `seed`, `cipherKey`, and `plaintext` are zeroed in `finally`. These are
 *     the only buffers the parser owns; the per-account `privateKey` arrays
 *     in the returned payload survive until the caller is done with them
 *     (see `useAsbAccountImport`).
 *   - The JSON-parsed object and the base64-encoded `private_key` strings
 *     inside it are immutable JS strings — we can't wipe them, but we drop
 *     references as soon as possible so GC can. The recovery phrase itself
 *     arrives as wordlist indices (caller-owned, caller-zeroed), never a
 *     string.
 */
export const decryptBackupPayload = (
    envelope: SecureBackupEnvelope,
    recoveryIndices: Uint16Array,
): SecureBackupPayload => {
    let seed: Nullable<Uint8Array> = null
    let cipherKey: Nullable<Uint8Array> = null
    let plaintext: Nullable<Uint8Array> = null

    try {
        try {
            seed = backupIndicesToKey(recoveryIndices)
        } catch {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.InvalidRecoveryKey,
            )
        }

        cipherKey = generateBackupCipherKey(seed)

        let ciphertext: Uint8Array
        try {
            ciphertext = decodeBoundedBase64(
                envelope.ciphertext,
                MAX_ASB_CIPHERTEXT_BYTES,
                'asb ciphertext',
            )
        } catch {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.MalformedEnvelope,
            )
        }

        plaintext = secretboxOpenWithPrependedNonce(ciphertext, cipherKey)
        if (!plaintext) {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.DecryptionFailed,
            )
        }

        let parsed: unknown
        try {
            parsed = JSON.parse(new TextDecoder().decode(plaintext))
        } catch {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.MalformedPayload,
            )
        }

        if (!isPlainObject(parsed) || !Array.isArray(parsed.accounts)) {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.MalformedPayload,
            )
        }

        const rows = parsed.accounts.flatMap(row => parseAccount(row) ?? [])
        const accounts = withoutDuplicateRebounds(rows.filter(isParsedAccount))
        const listed = new Set<Nullable<string>>(accounts.map(a => a.address))
        const unreadableAccountCount = rows.filter(
            row => !isParsedAccount(row) && !listed.has(row.declaredAddress),
        ).length

        if (accounts.length === 0 && unreadableAccountCount === 0) {
            throw new SecureBackupImportError(
                SecureBackupErrorReason.MalformedPayload,
            )
        }

        const providerName = isNonEmptyString(parsed.provider_name)
            ? parsed.provider_name
            : null
        const deviceId = isNonEmptyString(parsed.device_id)
            ? parsed.device_id
            : null

        return { accounts, unreadableAccountCount, providerName, deviceId }
    } finally {
        // Best-effort wipe. The base64 private-key strings inside `parsed`
        // are out of reach (immutable), but the binary buffers we owned
        // here — entropy, cipher key, decrypted plaintext — are gone now.
        zeroBytes(seed, cipherKey, plaintext)
    }
}
