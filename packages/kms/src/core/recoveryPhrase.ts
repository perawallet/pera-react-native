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
    generateOrderedUniqueId,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { SeedScheme } from '../constants'
import { algo25SeedToIndices } from '../crypto/algo25-utils'
import { entropyToIndices, isValidBip39Indices } from '../crypto/hdwallet-utils'
import { prepareHDMasterKey } from '../crypto/prepare-hd-master-key'
import { equalBytes, handOffSecret, zeroBytes } from '../crypto/secure-memory'
import {
    InvalidKeyError,
    KeyManagementError,
    MissingEntropyError,
    PassphraseMismatchError,
} from '../errors'
import type { commitSecret } from '../storage/secrets'
import { entropyChildIdOf, entropyChildMetadata, seedSchemeOf } from '../utils'
import { checkAccess } from './access'
import type { KmsCore } from './createKmsCore'

export type ExecuteWithMnemonicHandler<T> = (
    indices: Uint16Array,
) => T | Promise<T>

export type RecoveryPhraseDeps = Pick<
    KmsCore,
    'resolveSeedKey' | 'withSeedEntropy' | 'withExportedKey'
> & {
    keys: () => readonly Key[]
    commitSecret: typeof commitSecret
    mintPasskeyMainKey: (seedKeyId: string) => Promise<void>
}

export const createRecoveryPhraseOps = (deps: RecoveryPhraseDeps) => {
    /**
     * Runs `handler` with the mnemonic for the seed that minted `childKeyId`,
     * passed as a zeroable `Uint16Array` of BIP39 wordlist indices. The phrase
     * is rebuilt from keystore material (the BIP39 entropy secret-key, or the
     * algo25 seed) only for the duration of this call; the intermediate byte
     * buffers and the index buffer are all zeroed in `finally`.
     *
     * Indices (not `string[]`) are the currency here so the secret retained
     * across the handler's work — which may be async and PIN-gated — is a
     * buffer we can actually scrub, and holds opaque numbers rather than the
     * dictionary words a memory scanner could grep for. Handlers materialize
     * individual words via `mnemonicIndexToWord` only at the point of use.
     */
    const executeWithMnemonic = async <T>(
        childKeyId: string,
        domain: string,
        handler: ExecuteWithMnemonicHandler<T>,
    ): Promise<T> => {
        const seedKey = deps.resolveSeedKey(childKeyId)
        checkAccess(seedKey, domain)
        const scheme = seedSchemeOf(seedKey)
        if (!scheme) throw new InvalidKeyError(seedKey.id)

        const runWithIndices = async (indices: Uint16Array): Promise<T> => {
            try {
                return await handler(indices)
            } finally {
                zeroBytes(indices)
            }
        }

        if (scheme === SeedScheme.Bip39) {
            // The HD entropy lives in its own `secret-key` child (located by
            // metadata, not a derived id), so the seed's XHD root is never
            // exported just to recover the phrase. entropy → indices directly:
            // the phrase is never a string on the heap.
            let indices: Nullable<Uint16Array> = null
            try {
                indices = await deps.withSeedEntropy(
                    seedKey.id,
                    domain,
                    entropy => handOffSecret(entropyToIndices(entropy)),
                )
            } catch (error) {
                throw new MissingEntropyError(
                    seedKey.id,
                    error instanceof Error ? error : undefined,
                )
            }
            if (!indices) throw new MissingEntropyError(seedKey.id)
            return runWithIndices(indices)
        }

        // algo25 / quantum: the phrase derives from the seed's own
        // private-key bytes — both schemes share the 25-word format
        // (24 data words + 1 checksum over 32 bytes of entropy).
        return deps.withExportedKey(seedKey.id, domain, async seedData => {
            if (!seedData.privateKey) {
                throw new KeyManagementError('Seed has no private key bytes')
            }
            const seedBytes = new Uint8Array(seedData.privateKey)
            let indices: Uint16Array
            try {
                indices = algo25SeedToIndices(seedBytes)
            } finally {
                zeroBytes(seedBytes)
            }
            return runWithIndices(handOffSecret(indices))
        })
    }

    /**
     * Re-saves a Universal Wallet's entropy from the phrase the user typed, for
     * a wallet whose record is missing or unreadable ({@link MissingEntropyError}).
     * The phrase is accepted only if it reproduces the stored XHD root byte for
     * byte. `mnemonicIndices` stay the caller's to zero.
     */
    const restoreHDEntropy = async (
        childKeyId: string,
        domain: string,
        mnemonicIndices: Uint16Array,
    ): Promise<void> => {
        const seedKey = deps.resolveSeedKey(childKeyId)
        checkAccess(seedKey, domain)
        if (seedSchemeOf(seedKey) !== SeedScheme.Bip39) {
            throw new InvalidKeyError(seedKey.id)
        }
        // A mistyped phrase fails its checksum; to the user that is the same
        // as a phrase from another wallet.
        if (!isValidBip39Indices(mnemonicIndices)) {
            throw new PassphraseMismatchError(seedKey.id)
        }

        const { rootKey, entropy } = await prepareHDMasterKey({
            mnemonicIndices,
        })
        try {
            const isSameWallet = await deps.withExportedKey(
                seedKey.id,
                domain,
                seedData => {
                    if (!seedData.privateKey) return false
                    const stored = new Uint8Array(seedData.privateKey)
                    try {
                        return equalBytes(stored, rootKey)
                    } finally {
                        zeroBytes(stored)
                    }
                },
            )
            if (!isSameWallet) throw new PassphraseMismatchError(seedKey.id)

            // Rewriting an unreadable record in place keeps the passkey main
            // key, which is parented on that id, attached to the wallet.
            const entropyId =
                entropyChildIdOf(seedKey.id, deps.keys()) ??
                generateOrderedUniqueId()
            await deps.commitSecret({
                id: entropyId,
                bytes: entropy,
                metadata: entropyChildMetadata(seedKey.id),
            })
            const isReadBack = await deps.withSeedEntropy(
                seedKey.id,
                domain,
                stored => equalBytes(stored, entropy),
            )
            if (!isReadBack) {
                throw new MissingEntropyError(seedKey.id)
            }
        } finally {
            zeroBytes(rootKey, entropy)
        }

        await deps.mintPasskeyMainKey(seedKey.id)
    }

    return { executeWithMnemonic, restoreHDEntropy }
}
