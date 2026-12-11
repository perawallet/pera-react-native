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
import type { Nullable } from '@perawallet/wallet-core-shared'
import { MalformedBackupEncryptionKeyError } from '../../errors'
import type { Argon2idConfig, BackupId } from '../models'
import { decodeBase64Salt, isDerivableSaltLength } from './argon2idConfig'
import { deriveBackupAuthKeypair } from './deriveBackupAuthKeypair'
import { encodeBackupId } from './wireFormat'
import {
    deriveBackupChildKeys,
    type BackupChildKeys,
} from './deriveBackupChildKeys'
import { deriveBackupMasterKey } from './deriveBackupMasterKey'
import { backupMnemonicToPassword } from './backupMnemonicToPassword'

export type BackupKeys = {
    backupId: BackupId
    /** Symmetric AES key for payload encryption (`K_enc`). */
    encryptionKey: Uint8Array
    /** Ed25519 auth public key (forms the backupId). */
    authPublicKey: Uint8Array
    /** Ed25519 auth private key (64-byte tweetnacl secret key). */
    authSecretKey: Uint8Array
    /** HMAC key for hashing an address into an item key (`K_item`). */
    itemKey: Uint8Array
}

type DeriveBackupKeysParams = {
    mnemonic: string[]
    /** Base64-encoded salt generated at setup. */
    salt: string
    /** Defaults to this build's `ARGON2ID_CONFIG`; pass the backup's own only
     *  when it travelled alongside the phrase, as it does in a sync QR. */
    argon2id?: Argon2idConfig
}

export const deriveBackupKeys = async ({
    mnemonic,
    salt,
    argon2id,
}: DeriveBackupKeysParams): Promise<BackupKeys> => {
    let password: Nullable<Uint8Array> = null
    let masterKey: Nullable<Uint8Array> = null
    let childKeys: Nullable<BackupChildKeys> = null
    let secretKey: Nullable<Uint8Array> = null

    // base64-js maps characters outside the alphabet to zero bytes, so a
    // garbled paste of the right length would otherwise derive a plausible key
    // that opens nothing. A short one fails inside the native Argon2 instead.
    const saltBytes = decodeBase64Salt(salt)
    if (!saltBytes || !isDerivableSaltLength(saltBytes.length)) {
        throw new MalformedBackupEncryptionKeyError()
    }

    try {
        password = backupMnemonicToPassword(mnemonic)
        masterKey = await deriveBackupMasterKey(password, saltBytes, argon2id)
        childKeys = deriveBackupChildKeys(masterKey)

        const { publicKey, secretKey: authSecretKey } = deriveBackupAuthKeypair(
            childKeys.authSeed,
        )
        secretKey = authSecretKey

        return {
            backupId: encodeBackupId(publicKey),
            encryptionKey: childKeys.encryptionKey,
            authPublicKey: publicKey,
            authSecretKey: secretKey,
            itemKey: childKeys.itemKey,
        }
    } catch (error) {
        zeroBytes(childKeys?.encryptionKey, secretKey, childKeys?.itemKey)
        throw error
    } finally {
        zeroBytes(password, masterKey, childKeys?.authSeed)
    }
}
