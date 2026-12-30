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
import { commitSecret } from '../storage/secrets'
import { seedSchemeOf } from '../utils'
import { checkAccess } from './access'
import { createAlgo25Key, type Algo25KeyParams } from './algo25Key'
import { createKmsCore } from './createKmsCore'
import { createHDWalletKeyOps } from './hdWalletKey'
import { ensurePasskeyMainKey } from './passkeyMainKey'
import { createQuantumKey, type QuantumKeyParams } from './quantumKey'
import { createRecoveryPhraseOps } from './recoveryPhrase'
import { removeKeyTree, type GetPasskeyAnchorSeedIds } from './removeKeyTree'
import { parentIdOf } from './resolveSeed'

const keyStore = () => getProvider().key.store
const keys = () => getKeystoreStore().state.keys

const core = createKmsCore({ keyStore, keys })
const hdWallet = createHDWalletKeyOps({
    keyStore,
    commitSecret,
    ensurePasskeyMainKey: seedKeyId =>
        ensurePasskeyMainKey(keyStore(), seedKeyId),
})
const recoveryPhrase = createRecoveryPhraseOps({
    resolveSeedKey: core.resolveSeedKey,
    withSeedEntropy: core.withSeedEntropy,
    withExportedKey: core.withExportedKey,
    keys,
    commitSecret,
    mintPasskeyMainKey: hdWallet.mintPasskeyMainKey,
})

/**
 * Removes a seed a creation flow just minted, with its direct children, when
 * the account it backs can't be saved. Never for a wallet's seed: the
 * passkey main key hangs off those, and `removeKeyAndChildren` re-mints it.
 */
const discardMintedSeed = async (seedKeyId: string): Promise<void> => {
    const children = keys().filter(k => parentIdOf(k) === seedKeyId)
    for (const child of children) {
        await keyStore().remove(child.id)
    }
    await keyStore().remove(seedKeyId)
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
    let seed: Key
    try {
        seed = core.resolveSeedKey(keyId)
    } catch (error) {
        if (error instanceof KeyNotFoundError) return null
        throw error
    }
    if (seedSchemeOf(seed) === SeedScheme.Bip39) {
        return core.withSeedEntropy(seed.id, domain, handler)
    }
    checkAccess(seed, domain)
    const exported = await keyStore().export(seed.id)
    const { privateKey } = exported
    if (!privateKey) return null
    const material = new Uint8Array(privateKey)
    try {
        return await handler(material)
    } finally {
        zeroBytes(material, privateKey)
    }
}

/** {@link removeKeyTree} with the resolver required: only it can pick a safe heir for the passkey main key. */
const removeKeyAndChildren = (
    rootKeyId: string,
    getPasskeyAnchorSeedIds: GetPasskeyAnchorSeedIds,
): Promise<void> => removeKeyTree(rootKeyId, getPasskeyAnchorSeedIds)

/**
 * The KMS for code that can't use hooks, such as chain adapters; `useKMS` is a
 * binding over it. Signing, deriving, importing and reading a secret check an
 * ACL before the keystore is reached: `withExportedKey` the entry's own, the
 * rest the one governing the key. Creating, removing and minting the passkey
 * main key check none.
 */
export const kmsCore = {
    createAlgo25Key: (params?: Algo25KeyParams) =>
        createAlgo25Key(keyStore(), params),
    createHDWalletKey: hdWallet.createHDWalletKey,
    createQuantumKey: (params: QuantumKeyParams) =>
        createQuantumKey(keyStore(), params),
    deleteKey: core.deleteKey,
    deriveFromSeed: core.deriveFromSeed,
    deriveSecp256k1Child: core.deriveSecp256k1Child,
    discardMintedSeed,
    executeWithMnemonic: recoveryPhrase.executeWithMnemonic,
    exportSecp256k1Key: core.exportSecp256k1Key,
    getKey: core.getKey,
    getKeyOrThrow: core.getKeyOrThrow,
    getPQSigningInfo: core.getPQSigningInfo,
    getQuantumPublicKey: core.getQuantumPublicKey,
    hasSeedWithEntropy: core.hasSeedWithEntropy,
    importRawKey: core.importRawKey,
    importSecp256k1Key: core.importSecp256k1Key,
    mintPasskeyMainKey: hdWallet.mintPasskeyMainKey,
    persistHDMasterKey: hdWallet.persistHDMasterKey,
    removeKeyAndChildren,
    restoreHDEntropy: recoveryPhrase.restoreHDEntropy,
    seedIdOf: core.seedIdOf,
    sign: core.sign,
    signDataWithKey: core.signDataWithKey,
    signSecp256k1Digest: core.signSecp256k1Digest,
    signTransactionsWithKey: core.signTransactionsWithKey,
    withExportedKey: core.withExportedKey,
    withSeedEntropy: core.withSeedEntropy,
    withSeedMaterial,
}
