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
    algo25PublicKeyFromSeed,
    ALGO25_SEED_LENGTH,
    kmsCore,
    SIGNING_ACCESS_DOMAIN,
    zeroBytes,
} from '@perawallet/wallet-core-kms'
import type { LegacySecretCopy } from '@perawallet/wallet-core-migrate'
import {
    readAbsent,
    readFailed,
    readValue,
    type ReadResult,
    type SecretProof,
} from '@perawallet/wallet-core-shared'

// A bip39 seed behind the key hands over entropy: a length no algo25 derivation accepts is a failed read, and 32 bytes derive a public key that mismatches.
const replacementRead = async (
    signingKeyId: string,
    derive: (material: Uint8Array) => Uint8Array,
): Promise<ReadResult<Uint8Array>> => {
    try {
        const derived = await kmsCore.withSeedMaterial(
            signingKeyId,
            SIGNING_ACCESS_DOMAIN,
            derive,
        )
        return derived === null ? readAbsent() : readValue(derived)
    } catch {
        return readFailed('unknown')
    }
}

const publicKeyOfAlgo25Secret = (secretKey: Uint8Array): Uint8Array => {
    const seed = Uint8Array.from(secretKey.subarray(0, ALGO25_SEED_LENGTH))
    try {
        return algo25PublicKeyFromSeed(seed)
    } finally {
        zeroBytes(seed)
    }
}

/**
 * A single key proves by its public key, a wallet by its entropy; the replacement is read
 * by unsealing the seed behind `signingKeyId`. HD address keys are deleted under their
 * wallet's proof: each derives from that entropy at the path the import checked against
 * the address.
 */
export const legacySecretProof = (
    copy: LegacySecretCopy,
    signingKeyId: string,
): SecretProof => {
    switch (copy.kind) {
        case 'account-key': {
            return {
                kind: 'signing-key',
                source: async () =>
                    readValue(publicKeyOfAlgo25Secret(copy.bytes)),
                replacement: () =>
                    replacementRead(signingKeyId, material =>
                        algo25PublicKeyFromSeed(material),
                    ),
            }
        }
        case 'hd-wallet': {
            return {
                kind: 'seed',
                source: async () => readValue(Uint8Array.from(copy.bytes)),
                replacement: () =>
                    replacementRead(signingKeyId, material =>
                        Uint8Array.from(material),
                    ),
            }
        }
    }
}
