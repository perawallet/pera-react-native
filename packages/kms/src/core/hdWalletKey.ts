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
    Key,
    KeyData,
    KeyId,
    KeyStoreAPI,
} from '@algorandfoundation/keystore-core'
import { generateOrderedUniqueId, logger } from '@perawallet/wallet-core-shared'
import { SeedScheme } from '../constants'
import {
    prepareHDMasterKey,
    type PreparedHDMasterKey,
} from '../crypto/prepare-hd-master-key'
import { handOffSecret, zeroBytes } from '../crypto/secure-memory'
import type { commitSecret } from '../storage/secrets'
import { buildSeedMetadata, entropyChildMetadata } from '../utils'

export type HDWalletKeyResult = {
    seedKey: Key
}

export type PersistHDMasterKeyOptions = {
    shouldMintPasskeyMainKey?: boolean
}

export type HDWalletKeyParams = {
    id?: string
    /** Wordlist indices (`mnemonicWordsToIndices`) — never the phrase
     * itself, so no mnemonic string reaches the key path. */
    mnemonicIndices?: Uint16Array
}

export type HDWalletKeyDeps = {
    keyStore: () => KeyStoreAPI
    commitSecret: typeof commitSecret
    ensurePasskeyMainKey: (seedKeyId: KeyId) => Promise<KeyId>
}

export const createHDWalletKeyOps = (deps: HDWalletKeyDeps) => {
    // Degraded, not broken: the wallet is complete without a passkey main key,
    // and `repairs/0003-mint-passkey-main-key` back-fills it on a later launch.
    // Rolling the seed back here would destroy a wallet the user can still use.
    const mintPasskeyMainKey = async (seedKeyId: string): Promise<void> => {
        try {
            await deps.ensurePasskeyMainKey(seedKeyId)
        } catch (error) {
            logger.error('ensurePasskeyMainKey failed', { error })
        }
    }

    /**
     * Saves the seed and its entropy child, zeroing `rootKey` and `entropy`.
     * `shouldMintPasskeyMainKey: false` leaves the passkey main key to a later
     * `mintPasskeyMainKey`, for a seed saved before the user confirmed it.
     */
    const persistHDMasterKey = async (
        prepared: PreparedHDMasterKey,
        { shouldMintPasskeyMainKey = true }: PersistHDMasterKeyOptions = {},
    ): Promise<HDWalletKeyResult> => {
        const { keyId, rootKey, entropy } = prepared

        const metadata = buildSeedMetadata({ scheme: SeedScheme.Bip39 })

        try {
            // These bytes are the 96-byte XHD extended root key, not a BIP-39
            // seed: `deriveFromSeed` injects them straight into the
            // BIP32-Ed25519 shim, and it rejects any parent not typed
            // `hd-root-key`. The mnemonic is rebuilt from the entropy child
            // below, never from these bytes.
            const rootKeyData: KeyData = {
                id: keyId,
                type: 'hd-root-key',
                algorithm: 'raw',
                extractable: true,
                keyUsages: ['deriveKey', 'deriveBits'],
                privateKey: rootKey,
                metadata,
            }

            const keyStore = deps.keyStore()
            await keyStore.import(rootKeyData, 'raw')

            // Entropy lives in a separate `secret-key` child, not in the seed
            // metadata, so it never leaks through the seed's reactive snapshot
            // or `keyStore.export()`. The child is found later by its metadata
            // (`entropyChildMetadata`), not a derived id. `commitSecret` copies
            // the bytes; the originals are zeroed below.
            //
            // Transactional: a seed without its entropy child can't rebuild its
            // mnemonic, so it's unrecoverable. If the commit fails, roll back
            // the just-imported seed rather than persist that partial state.
            try {
                await deps.commitSecret({
                    id: generateOrderedUniqueId(),
                    bytes: entropy,
                    metadata: entropyChildMetadata(keyId),
                })
            } catch (error) {
                await keyStore.remove(keyId).catch(() => {})
                throw error
            }

            if (shouldMintPasskeyMainKey) await mintPasskeyMainKey(keyId)
        } finally {
            zeroBytes(rootKey, entropy)
        }

        return {
            seedKey: {
                id: keyId,
                type: 'hd-root-key',
                algorithm: 'raw',
                extractable: true,
                metadata,
            },
        }
    }

    const createHDWalletKey = async (
        params?: HDWalletKeyParams,
    ): Promise<HDWalletKeyResult> => {
        const prepared = await prepareHDMasterKey(params)
        return persistHDMasterKey({
            keyId: prepared.keyId,
            rootKey: handOffSecret(prepared.rootKey),
            entropy: handOffSecret(prepared.entropy),
        })
    }

    return {
        createHDWalletKey,
        persistHDMasterKey,
        mintPasskeyMainKey,
    }
}
