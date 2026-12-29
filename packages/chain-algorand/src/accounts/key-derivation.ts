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

import { sha512_256 } from '@noble/hashes/sha2.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import {
    assertFirstHdPath,
    isSameSigningScheme,
    signingSchemeKey,
    type DeriveOpts,
    type KeyDerivation,
} from '@perawallet/wallet-core-chain-contract'
import { SIGNING_ACCESS_DOMAIN } from '@perawallet/wallet-core-kms'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import { ALGORAND_ED25519_SCHEME } from '../signing-schemes'
import { algorandAddressCodec } from './address-codec'
import { ALGORAND_HD_DERIVATION_TYPE } from './constants'
import { algorandHdDerivationRequest } from './hd-derivation'

/** Part of the stored id of every imported key, which is how a recovered one is told from a stranger's. */
export const ALGORAND_RAW_KEY_ID_PREFIX = 'algorand-raw-'

// Quantum accounts are minted from a seed through the keystore's Falcon
// generator, not derived along a BIP44 path, so this derivation is Ed25519 only.
const assertEd25519 = (opts: DeriveOpts): void => {
    if (!isSameSigningScheme(opts.scheme, ALGORAND_ED25519_SCHEME)) {
        throw new Error(
            `Algorand HD derivation cannot derive ${signingSchemeKey(opts.scheme)}`,
        )
    }
}

export const algorandKeyDerivation: KeyDerivation = {
    chainId: ALGORAND_CHAIN_ID,
    deriveAccount: async (kms, seedRef, account, keyIndex, opts) => {
        assertFirstHdPath(ALGORAND_CHAIN_ID, opts)
        assertEd25519(opts)
        const key = await kms.deriveFromSeed(
            seedRef,
            {
                ...algorandHdDerivationRequest(
                    seedRef,
                    account,
                    keyIndex,
                    ALGORAND_HD_DERIVATION_TYPE,
                ),
                scheme: opts.scheme,
            },
            SIGNING_ACCESS_DOMAIN,
        )
        return {
            ...key,
            address: algorandAddressCodec.fromPublicKey(key.publicKey, opts),
        }
    },
    importRawKey: async (kms, bytes, opts) => {
        assertEd25519(opts)
        // Keyed by a hash of the key so the id is stable across imports and
        // never carries key bytes.
        const id = `${ALGORAND_RAW_KEY_ID_PREFIX}${bytesToHex(sha512_256(bytes)).slice(0, 32)}`
        const key = await kms.importRawKey(
            bytes,
            { scheme: opts.scheme, id },
            SIGNING_ACCESS_DOMAIN,
        )
        return {
            keyPairId: key.keyPairId,
            address: algorandAddressCodec.fromPublicKey(key.publicKey, opts),
        }
    },
}
