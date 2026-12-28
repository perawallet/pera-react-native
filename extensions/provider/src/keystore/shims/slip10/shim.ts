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

import { parseSlip10Path, type Slip10Ed25519Binding } from './binding'
import { generateEntropyChild } from '../secp256k1/entropyChild'
import { algorithmNameOf, extendHost } from '../hostSubtle'

export const SLIP10_ED25519_ALGORITHM = 'SLIP10-Ed25519'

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
        return generateEntropyChild(host, algorithm, extractable, keyUsages, {
            algorithm: SLIP10_ED25519_ALGORITHM,
            label: 'SLIP-10 ed25519',
            parsePath: parseSlip10Path,
            binding,
        })
    }) as SubtleCrypto['generateKey']

    return extendHost(host, { generateKey })
}
