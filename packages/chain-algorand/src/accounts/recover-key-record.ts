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
    algo25SignKeyId,
    FALCON_CHILD_KEY_TYPE,
    PQ_DERIVATION_CANONICAL,
    PQ_DERIVATION_LEGACY,
    quantumSignKeyId,
    SeedScheme,
    type PQDerivation,
    seedSchemeOf,
} from '@perawallet/wallet-core-kms'
import type { Optional } from '@perawallet/wallet-core-shared'
import { deriveQuantumAddress } from '../blockchain'
import { ALGORAND_ED25519_SCHEME } from '../signing-schemes'
import { algorandAddressCodec } from './address-codec'
import { ALGORAND_HD_DERIVATION_TYPE } from './constants'
import { hdDerivedKeyId } from './hd-derivation'
import { ALGORAND_RAW_KEY_ID_PREFIX } from './key-derivation'
import { quantumNative } from './quantum'

const isIndex = (value: unknown): value is number =>
    typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

const parentOf = (
    key: KeystoreEntry,
    keys: readonly KeystoreEntry[],
): Optional<KeystoreEntry> => {
    const parentKeyId: unknown = key.metadata?.parentKeyId
    return typeof parentKeyId === 'string'
        ? keys.find(held => held.id === parentKeyId)
        : undefined
}

const recoverHd = (
    key: KeystoreEntry,
    publicKey: Uint8Array,
    parent: Optional<KeystoreEntry>,
    scope: ChainScope,
): Optional<RecoveredKeyRecord> => {
    if (!parent || seedSchemeOf(parent) !== SeedScheme.Bip39) return undefined
    const { account } = key.metadata ?? {}
    const index = key.metadata?.index ?? key.metadata?.keyIndex
    if (!isIndex(account) || !isIndex(index)) return undefined
    if (
        key.id !==
        hdDerivedKeyId(parent.id, account, index, ALGORAND_HD_DERIVATION_TYPE)
    ) {
        return undefined
    }
    return {
        custody: {
            kind: 'local',
            seed: 'bip39',
            hd: { account, keyIndex: index },
        },
        entry: {
            address: algorandAddressCodec.fromPublicKey(publicKey, {
                scheme: ALGORAND_ED25519_SCHEME,
                networkId: scope.networkId,
            }),
            keyPairId: key.id,
        },
    }
}

const recoverStandalone = (
    key: KeystoreEntry,
    publicKey: Uint8Array,
    parent: Optional<KeystoreEntry>,
    scope: ChainScope,
): Optional<RecoveredKeyRecord> => {
    const isAlgo25Child =
        parent !== undefined &&
        seedSchemeOf(parent) === SeedScheme.Algo25 &&
        key.id === algo25SignKeyId(parent.id)
    const isRawImport =
        parent === undefined &&
        typeof key.metadata?.parentKeyId !== 'string' &&
        key.id.startsWith(ALGORAND_RAW_KEY_ID_PREFIX)
    if (!isAlgo25Child && !isRawImport) return undefined
    return {
        custody: { kind: 'local', seed: null },
        entry: {
            address: algorandAddressCodec.fromPublicKey(publicKey, {
                scheme: ALGORAND_ED25519_SCHEME,
                networkId: scope.networkId,
            }),
            keyPairId: key.id,
        },
    }
}

const recoverQuantum = (
    key: KeystoreEntry,
    publicKey: Uint8Array,
    parent: Optional<KeystoreEntry>,
): Optional<RecoveredKeyRecord> => {
    if (!parent || seedSchemeOf(parent) !== SeedScheme.Quantum) {
        return undefined
    }
    const derivations: PQDerivation[] = [
        PQ_DERIVATION_LEGACY,
        PQ_DERIVATION_CANONICAL,
    ]
    const isMinted = derivations.some(
        derivation => key.id === quantumSignKeyId(parent.id, derivation),
    )
    if (!isMinted) return undefined
    return {
        custody: { kind: 'local', seed: 'quantum' },
        entry: {
            address: deriveQuantumAddress(publicKey),
            keyPairId: key.id,
            native: quantumNative(publicKey),
        },
    }
}

/**
 * Algorand's `recoverKeyRecord`: rebuilds the record of an account this chain
 * minted from its signing key and the seed above it. Anything whose id is not
 * the one the minting code gives it is left alone, since the id is what ties a
 * key to the account kind.
 */
export const recoverAlgorandKeyRecord = (
    key: KeystoreEntry,
    keys: readonly KeystoreEntry[],
    scope: ChainScope,
): Optional<RecoveredKeyRecord> => {
    try {
        if (!key.publicKey) return undefined
        const publicKey = new Uint8Array(key.publicKey)
        const parent = parentOf(key, keys)
        switch (key.type) {
            case 'hd-derived-ed25519': {
                return recoverHd(key, publicKey, parent, scope)
            }
            case 'ed25519': {
                return recoverStandalone(key, publicKey, parent, scope)
            }
            case FALCON_CHILD_KEY_TYPE: {
                return recoverQuantum(key, publicKey, parent)
            }
            default: {
                return undefined
            }
        }
    } catch {
        return undefined
    }
}
