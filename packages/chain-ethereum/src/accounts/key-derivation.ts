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

import { keccak256 } from 'viem'
import {
    assertFirstHdPath,
    isSameSigningScheme,
    signingSchemeKey,
    type DeriveOpts,
    type KeyDerivation,
} from '@perawallet/wallet-core-chain-contract'
import { SIGNING_ACCESS_DOMAIN } from '@perawallet/wallet-core-kms/constants'
import { evmAddressFromPublicKey } from './address-codec'
import type { EvmChain } from '../chains/types'
import { EVM_SIGNING_SCHEME } from '../signing-schemes'
import { ethereumHdKeyId, ethereumHdPath } from './hd-derivation'

const assertSecp256k1 = (opts: DeriveOpts): void => {
    if (!isSameSigningScheme(opts.scheme, EVM_SIGNING_SCHEME)) {
        throw new Error(
            `Ethereum keys are ${signingSchemeKey(EVM_SIGNING_SCHEME)} only, got ${signingSchemeKey(opts.scheme)}`,
        )
    }
}

/** Part of the stored id of every imported key, which is how a recovered one is told from a stranger's. */
export const ETHEREUM_RAW_KEY_ID_PREFIX = 'ethereum-raw-'

/** Stable per key, so a re-import collides on one entry instead of adding a second; never carries key bytes. */
export const ethereumRawKeyId = (privateKey: Uint8Array): string =>
    `${ETHEREUM_RAW_KEY_ID_PREFIX}${keccak256(privateKey).slice(2, 34)}`

// Every EVM chain derives the same key at the same coordinates under the same
// id, so one seed's account is one key across them.
export const createEvmKeyDerivation = (chain: EvmChain): KeyDerivation => ({
    chainId: chain.row.id,
    deriveAccount: async (kms, seedRef, account, keyIndex, opts) => {
        assertFirstHdPath(chain.row.id, opts)
        assertSecp256k1(opts)
        const key = await kms.deriveFromSeed(
            seedRef,
            {
                scheme: EVM_SIGNING_SCHEME,
                path: ethereumHdPath(account, keyIndex),
                id: ethereumHdKeyId(seedRef, account, keyIndex),
            },
            SIGNING_ACCESS_DOMAIN,
        )
        return {
            ...key,
            address: evmAddressFromPublicKey(key.publicKey, opts),
        }
    },
    importRawKey: async (kms, bytes, opts) => {
        assertSecp256k1(opts)
        const key = await kms.importRawKey(
            bytes,
            { scheme: EVM_SIGNING_SCHEME, id: ethereumRawKeyId(bytes) },
            SIGNING_ACCESS_DOMAIN,
        )
        return {
            keyPairId: key.keyPairId,
            address: evmAddressFromPublicKey(key.publicKey, opts),
        }
    },
})
