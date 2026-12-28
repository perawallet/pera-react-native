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

import type {
    KeystoreEntry,
    RecoveredKeyRecord,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    SECP256K1_DERIVED_KEY_TYPE,
    SECP256K1_IMPORTED_KEY_TYPE,
    SEED_BEARING_KEY_TYPES,
    SeedScheme,
} from '@perawallet/wallet-core-kms/constants'
import type { Optional } from '@perawallet/wallet-core-shared'
import { EVM_SIGNING_SCHEME } from '../signing-schemes'
import { evmAddressFromPublicKey } from './address-codec'
import { ethereumHdKeyId, ethereumHdPath } from './hd-derivation'
import { ETHEREUM_RAW_KEY_ID_PREFIX } from './key-derivation'

// Where the position is read from; the path and id checks below confirm it.
const HD_KEY_ID = /-acc(\d+)-idx(\d+)$/

const addressOf = (publicKey: Uint8Array, scope: ChainScope): string =>
    evmAddressFromPublicKey(publicKey, {
        scheme: EVM_SIGNING_SCHEME,
        networkId: scope.networkId,
    })

const isBip39Seed = (key: Optional<KeystoreEntry>): key is KeystoreEntry =>
    key !== undefined &&
    SEED_BEARING_KEY_TYPES.has(key.type) &&
    (key.metadata as Optional<{ scheme?: unknown }>)?.scheme ===
        SeedScheme.Bip39

const recoverHd = (
    key: KeystoreEntry,
    keys: readonly KeystoreEntry[],
    publicKey: Uint8Array,
    scope: ChainScope,
): Optional<RecoveredKeyRecord> => {
    const parentKeyId: unknown = key.metadata?.parentKeyId
    const parent =
        typeof parentKeyId === 'string'
            ? keys.find(held => held.id === parentKeyId)
            : undefined
    const path: unknown = key.metadata?.path
    const match = HD_KEY_ID.exec(key.id)
    if (!isBip39Seed(parent) || !match) return undefined
    const account = Number(match[1])
    const keyIndex = Number(match[2])
    if (
        !Number.isSafeInteger(account) ||
        !Number.isSafeInteger(keyIndex) ||
        path !== ethereumHdPath(account, keyIndex) ||
        key.id !== ethereumHdKeyId(parent.id, account, keyIndex)
    ) {
        return undefined
    }
    return {
        custody: {
            kind: 'local',
            seed: SeedScheme.Bip39,
            hd: { account, keyIndex },
        },
        entry: { address: addressOf(publicKey, scope), keyPairId: key.id },
    }
}

/**
 * Ethereum's `recoverKeyRecord`: rebuilds the record of an account this chain
 * minted from its signing key. A derived key counts only when its id and path
 * are the ones the derivation gives its position, and an imported one only
 * when it carries no parent and the id prefix imports use.
 */
export const recoverEthereumKeyRecord = (
    key: KeystoreEntry,
    keys: readonly KeystoreEntry[],
    scope: ChainScope,
): Optional<RecoveredKeyRecord> => {
    try {
        if (!key.publicKey) return undefined
        const publicKey = new Uint8Array(key.publicKey)
        if (key.type === SECP256K1_DERIVED_KEY_TYPE) {
            return recoverHd(key, keys, publicKey, scope)
        }
        if (
            key.type === SECP256K1_IMPORTED_KEY_TYPE &&
            typeof key.metadata?.parentKeyId !== 'string' &&
            key.id.startsWith(ETHEREUM_RAW_KEY_ID_PREFIX)
        ) {
            return {
                custody: { kind: 'local', seed: null },
                entry: {
                    address: addressOf(publicKey, scope),
                    keyPairId: key.id,
                },
            }
        }
        return undefined
    } catch {
        return undefined
    }
}
