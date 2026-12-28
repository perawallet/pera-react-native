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
import { parseSlip10Path, type Slip10Ed25519Binding } from './binding'
import { bip39SeedFromEntropy } from '../secp256k1/bip39Seed'
import { algorithmNameOf, extendHost, paramBytes } from '../hostSubtle'

export const SLIP10_ED25519_ALGORITHM = 'SLIP10-Ed25519'

type Slip10Ed25519Params = {
    name: string
    path?: string
}

/**
 * Adds SLIP-10 ed25519 derivation to a host Subtle.
 * `generateKey({ entropy, path })` derives the child of a BIP39 seed and hands
 * its material to the engine on the returned handles. The engine signs with the
 * host's own Ed25519, so nothing else is overridden.
 */
export const withSubtleSlip10Ed25519 = (
    host: SubtleCrypto,
    binding: Slip10Ed25519Binding,
): SubtleCrypto => {
    const generateKey = (async (
        algorithm: AlgorithmIdentifier,
        extractable: boolean,
        keyUsages: KeyUsage[],
    ) => {
        if (algorithmNameOf(algorithm) !== SLIP10_ED25519_ALGORITHM) {
            return host.generateKey(
                algorithm as AlgorithmIdentifier & RsaHashedKeyGenParams,
                extractable,
                keyUsages,
            )
        }
        const entropy = paramBytes(algorithm, 'entropy')
        let seed: Optional<Uint8Array>
        try {
            const path = (algorithm as Slip10Ed25519Params).path
            if (typeof path !== 'string') {
                throw new InvalidKeyDataError(
                    'SLIP-10 ed25519 generateKey requires a path',
                )
            }
            parseSlip10Path(path)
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
            const keyAlgorithm = { name: SLIP10_ED25519_ALGORITHM }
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
    }) as SubtleCrypto['generateKey']

    return extendHost(host, { generateKey })
}
