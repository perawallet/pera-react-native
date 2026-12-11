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

import type { Key } from '@algorandfoundation/keystore-core'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { SeedScheme } from '../constants'
import { zeroBytes } from '../crypto/secure-memory'
import { KeyNotFoundError } from '../errors'
import { withSecret } from '../storage/secrets'
import { entropyChildIdOf, expiresAtOf, seedSchemeOf } from '../utils'
import { checkAccess } from './access'
import { createAlgo25Key, type Algo25KeyParams } from './algo25Key'
import { createKmsCore } from './createKmsCore'
import { createQuantumKey, type QuantumKeyParams } from './quantumKey'
import { parentIdOf, resolveSeedKeyFrom } from './resolveSeed'

const core = createKmsCore({
    keyStore: () => getProvider().key.store,
    keys: () => getKeystoreStore().state.keys,
})

/** `null` for a missing key or a seed past its expiry; unlike `useKMS().getKey`, never removes it. */
const getKey = (keyId: string): Nullable<Key> => {
    const keys = getKeystoreStore().state.keys
    const key = keys.find(k => k.id === keyId)
    if (!key) return null
    const parentId = parentIdOf(key)
    const seed = parentId ? keys.find(k => k.id === parentId) : key
    const expiresAt = seed ? expiresAtOf(seed) : undefined
    return expiresAt && Date.now() > expiresAt.getTime() ? null : key
}

/**
 * Removes a seed a creation flow just minted, with its direct children, when
 * the account it backs can't be saved. Never for a wallet's seed: the
 * passkey main key hangs off those, and `useKMS().removeKeyAndChildren`
 * re-mints it.
 */
const discardMintedSeed = async (seedKeyId: string): Promise<void> => {
    const keyStore = getProvider().key.store
    const children = getKeystoreStore().state.keys.filter(
        k => parentIdOf(k) === seedKeyId,
    )
    for (const child of children) {
        await keyStore.remove(child.id)
    }
    await keyStore.remove(seedKeyId)
}

/**
 * Runs `handler` with the recovery material of the seed that governs `keyId`: the
 * BIP39 entropy for a bip39 seed, the seed's private-key bytes otherwise. The bytes are
 * zeroed once `handler` settles, so it must return a copy. `null` when the seed, its
 * entropy record or its private key is missing, or the seed is past its expiry; a domain the seed's ACL does not grant
 * throws `KeyAccessError`.
 */
const withSeedMaterial = async <T>(
    keyId: string,
    domain: string,
    handler: (material: Uint8Array) => T | Promise<T>,
): Promise<Nullable<T>> => {
    const keys = getKeystoreStore().state.keys
    let seed: Key
    try {
        seed = resolveSeedKeyFrom(keys, keyId)
    } catch (error) {
        if (error instanceof KeyNotFoundError) return null
        throw error
    }
    const expiresAt = expiresAtOf(seed)
    if (expiresAt && Date.now() > expiresAt.getTime()) return null
    checkAccess(seed, domain)
    if (seedSchemeOf(seed) === SeedScheme.Bip39) {
        const entropyId = entropyChildIdOf(seed.id, keys)
        return entropyId ? withSecret(entropyId, handler) : null
    }
    const exported = await getProvider().key.store.export(seed.id)
    const { privateKey } = exported
    if (!privateKey) return null
    const material = new Uint8Array(privateKey)
    try {
        return await handler(material)
    } finally {
        zeroBytes(material, privateKey)
    }
}

/**
 * The KMS for callers that can't use hooks, such as chain adapters. Every
 * operation resolves the governing seed and runs its ACL check before the
 * keystore is reached.
 */
export const kmsCore = {
    deriveFromSeed: core.deriveFromSeed,
    importRawKey: core.importRawKey,
    sign: core.sign,
    getKey,
    withSeedMaterial,
    createAlgo25Key: (params?: Algo25KeyParams) =>
        createAlgo25Key(getProvider().key.store, params),
    createQuantumKey: (params: QuantumKeyParams) =>
        createQuantumKey(getProvider().key.store, params),
    discardMintedSeed,
}
