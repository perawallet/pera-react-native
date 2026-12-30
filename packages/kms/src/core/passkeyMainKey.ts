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

import type { Key, KeyId, KeyStoreAPI } from '@algorandfoundation/keystore-core'
import {
    getKeystoreStore,
    PASSKEY_MAIN_KEY_SCHEME,
    passkeyMainKeyId,
} from '@perawallet/wallet-extension-provider'
import type { Optional, Nullable } from '@perawallet/wallet-core-shared'
import { KeyManagementError } from '../errors'
import { entropyChildIdOf } from '../utils'

export { PASSKEY_MAIN_KEY_SCHEME, passkeyMainKeyId }

export const isPasskeyMainKey = (key: Key): boolean =>
    key.type === 'hd-root-key' &&
    (key.metadata as Optional<{ scheme?: unknown }>)?.scheme ===
        PASSKEY_MAIN_KEY_SCHEME

/**
 * The first passkey main key found, or `null`. Not scoped to a seed: a saved
 * wallet mints one only when the device has none. A Cloud Backup restore can
 * add one per seed, for the restored passkeys whose PRF secret is pinned to it.
 */
export const findPasskeyMainKey = (): Nullable<Key> =>
    getKeystoreStore().state.keys.find(isPasskeyMainKey) ?? null

/** Mints `seedKeyId`'s main key from its BIP39 entropy child, without the device-wide short-circuit. */
export const generatePasskeyMainKey = (
    keyStore: KeyStoreAPI,
    seedKeyId: KeyId,
    entropyChildId: KeyId,
): Promise<KeyId> =>
    keyStore.generate({
        // `algorithm: 'P256'` is what routes this to `generateDP256Main`
        // rather than the XHD `generateHDRoot` — both are `hd-root-key`.
        type: 'hd-root-key',
        algorithm: 'P256',
        extractable: false,
        keyUsages: ['deriveBits', 'deriveKey'],
        params: {
            parentKeyId: entropyChildId,
            id: passkeyMainKeyId(seedKeyId),
        },
    })

/** The device's passkey main key, minted from `seedKeyId`'s entropy child if there is none. */
export const ensurePasskeyMainKey = async (
    keyStore: KeyStoreAPI,
    seedKeyId: KeyId,
): Promise<KeyId> => {
    const existing = findPasskeyMainKey()
    if (existing) return existing.id

    // The BIP39 entropy child, never the XHD root: `generateDP256Main`
    // PBKDF2s the parent's stored bytes as-is, and the 96-byte extended
    // root is not what the passkey hierarchy is defined against.
    const entropyChildId = entropyChildIdOf(
        seedKeyId,
        getKeystoreStore().state.keys,
    )
    if (!entropyChildId) {
        throw new KeyManagementError(
            `Seed ${seedKeyId} has no entropy child to derive a passkey main key from`,
        )
    }

    return generatePasskeyMainKey(keyStore, seedKeyId, entropyChildId)
}
