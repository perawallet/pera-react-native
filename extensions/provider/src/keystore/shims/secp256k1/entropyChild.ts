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

import {
    createKeyHandle,
    InvalidKeyDataError,
} from '@algorandfoundation/keystore-core'
import type { Optional } from '@perawallet/wallet-core-shared'
import { bip39SeedFromEntropy } from './bip39Seed'
import { paramBytes } from '../hostSubtle'

/** What a shim derives from a wallet's BIP39 entropy. */
export type EntropyChildScheme = {
    algorithm: string
    /** How errors name the scheme. */
    label: string
    /** Throws on a path the scheme can't derive. */
    parsePath: (path: string) => number[]
    binding: {
        /** Child private key at `path` under a BIP39 seed. Caller zeroes it. */
        deriveChildPrivateKey(seed: Uint8Array, path: string): Uint8Array
        publicKeyOf(privateKey: Uint8Array): Uint8Array
    }
}

/**
 * `generateKey({ entropy, path })`: the child of the BIP39 seed, its material
 * attached to the handles for the engine to seal. Zeroes the entropy and the
 * seed always, and the child too if it fails before the handles exist.
 */
export const generateEntropyChild = async (
    host: SubtleCrypto,
    params: AlgorithmIdentifier,
    extractable: boolean,
    keyUsages: KeyUsage[],
    { algorithm, label, parsePath, binding }: EntropyChildScheme,
): Promise<CryptoKeyPair> => {
    const entropy = paramBytes(params, 'entropy')
    let seed: Optional<Uint8Array>
    try {
        const { path } = params as { path?: string }
        if (typeof path !== 'string') {
            throw new InvalidKeyDataError(
                `${label} generateKey requires a path`,
            )
        }
        parsePath(path)
        seed = await bip39SeedFromEntropy(host, entropy)
        const privateKey = binding.deriveChildPrivateKey(seed, path)
        let publicKey: Uint8Array
        try {
            publicKey = binding.publicKeyOf(privateKey)
        } catch (error) {
            // Past this point the engine owns and zeroes the key; before it,
            // nothing else would.
            privateKey.fill(0)
            throw error
        }
        const keyAlgorithm = { name: algorithm }
        return {
            publicKey: createKeyHandle(
                'public',
                keyAlgorithm,
                true,
                keyUsages.filter(usage => usage === 'verify'),
                publicKey,
            ),
            privateKey: createKeyHandle(
                'private',
                keyAlgorithm,
                extractable,
                keyUsages.filter(usage => usage === 'sign'),
                privateKey,
            ),
        }
    } finally {
        entropy.fill(0)
        seed?.fill(0)
    }
}
