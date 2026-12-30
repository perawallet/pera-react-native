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

import type { Key, KeyStoreAPI } from '@algorandfoundation/keystore-core'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    resolvePQSigningInfo,
    type PQSigningInfo,
} from '../crypto/pq/resolvePQSigningInfo'
import { KeyManagementError, KeyNotFoundError } from '../errors'
import { FALCON_CHILD_KEY_TYPE } from '../models/keys'
import { entropyChildIdOf, expiresAtOf, isSeedKey } from '../utils'
import { parentIdOf, resolveSeedKeyFrom } from './resolveSeed'

export type KeyLookupDeps = {
    /** Read per call: the provider is registered at boot, after module evaluation. */
    keyStore: () => KeyStoreAPI
    keys: () => readonly Key[]
}

export const createKeyLookup = (deps: KeyLookupDeps) => {
    const findKey = (keyId: Optional<string>): Optional<Key> =>
        deps.keys().find(k => k.id === keyId)

    const seedIdOf = (childKeyId: Optional<string>): Optional<string> =>
        parentIdOf(findKey(childKeyId))

    // Not awaited, so `getKey` stays synchronous. Logged here because a
    // rejection outside React would otherwise go unseen.
    const removeExpiredSeed = (seedKeyId: string): void => {
        void deps
            .keyStore()
            .remove(seedKeyId)
            .catch(error => {
                logger.error('removing an expired seed failed', { error })
            })
    }

    /**
     * `null` for a missing key, or for a seed past its expiry and its
     * children. An expired seed is also removed from the keystore.
     */
    const getKey = (keyId: string): Nullable<Key> => {
        const key = findKey(keyId)
        if (!key) return null
        // Expiry is stamped on the seed, so a child is checked through its parent.
        const seed = isSeedKey(key) ? key : findKey(seedIdOf(keyId))
        const expiresAt = seed ? expiresAtOf(seed) : undefined
        if (seed && expiresAt && Date.now() > expiresAt.getTime()) {
            removeExpiredSeed(seed.id)
            return null
        }
        return key
    }

    const getKeyOrThrow = (keyId: string): Key => {
        const key = getKey(keyId)
        if (!key) throw new KeyNotFoundError(keyId)
        return key
    }

    /** The seed that governs `childKeyId`; a seed id is accepted too. */
    const resolveSeedKey = (childKeyId: string): Key =>
        getKeyOrThrow(resolveSeedKeyFrom(deps.keys(), childKeyId).id)

    const hasSeedWithEntropy = (seedKeyId: string): boolean => {
        const keys = deps.keys()
        const seed = keys.find(k => k.id === seedKeyId)
        if (!seed || !isSeedKey(seed)) return false
        return entropyChildIdOf(seedKeyId, keys) !== undefined
    }

    /**
     * The Falcon public-key bytes committed on the quantum signing child at
     * `keyPairId`. Read from the keystore entry rather than
     * `keyStore.export`: the child is minted `extractable: false`, so only the
     * public half the entry records is readable at all.
     */
    const getQuantumPublicKey = (keyPairId: string): Uint8Array => {
        const child = findKey(keyPairId)
        if (!child?.publicKey) {
            throw new KeyManagementError(
                `No quantum public key for keyPairId ${keyPairId}`,
            )
        }
        // An Ed25519 child also carries a `publicKey`, so without this check a
        // caller that resolved `account.keyPairId` to a non-Falcon child would
        // silently get the wrong bytes.
        if (child.type !== FALCON_CHILD_KEY_TYPE) {
            throw new KeyManagementError(
                `keyPairId ${keyPairId} is not a quantum key (type: ${child.type})`,
            )
        }
        return new Uint8Array(child.publicKey)
    }

    /** {@link resolvePQSigningInfo}, which holds the scheme rules, behind the expiry check. */
    const getPQSigningInfo = (keyPairId: string): Nullable<PQSigningInfo> => {
        resolveSeedKey(keyPairId)
        // One snapshot for both halves of the decision, so a removal between
        // two reads can't resolve against a seed that no longer exists.
        return resolvePQSigningInfo(deps.keys(), keyPairId)
    }

    return {
        getKey,
        getKeyOrThrow,
        seedIdOf,
        resolveSeedKey,
        hasSeedWithEntropy,
        getQuantumPublicKey,
        getPQSigningInfo,
    }
}
