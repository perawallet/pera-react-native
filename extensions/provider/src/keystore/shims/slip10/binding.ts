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

import { hmac } from '@noble/hashes/hmac.js'
import { sha512 } from '@noble/hashes/sha2.js'
import nacl from 'tweetnacl'
import { InvalidKeyDataError } from '@algorandfoundation/keystore-core'
import type { Optional } from '@perawallet/wallet-core-shared'
import { parseBip32Path } from '../secp256k1/binding'

const HARDENED_OFFSET = 2 ** 31
const KEY_LENGTH = 32
const INDEX_LENGTH = 4
const MASTER_HMAC_KEY = new TextEncoder().encode('ed25519 seed')

/** The key operations the SLIP-10 shim needs, injected so platforms can swap the library. */
export type Slip10Ed25519Binding = {
    /** SLIP-10 ed25519 child private key at `path` under a BIP39 seed. Caller zeroes it. */
    deriveChildPrivateKey(seed: Uint8Array, path: string): Uint8Array
    /** 32-byte Ed25519 public key. */
    publicKeyOf(privateKey: Uint8Array): Uint8Array
}

/** Child indices along `path`, offset by 2^31. Throws unless every segment is hardened. */
export const parseSlip10Path = (path: string): number[] => {
    const indices = parseBip32Path(path)
    // SLIP-10 defines no non-hardened ed25519 child.
    if (indices.some(index => index < HARDENED_OFFSET)) {
        throw new InvalidKeyDataError(
            'a SLIP-10 ed25519 path has hardened segments only',
        )
    }
    return indices
}

/**
 * The 32-byte private key at `path`. Each HMAC-SHA512 output is one node,
 * `key‖chainCode`, and is zeroed once its child exists.
 */
export const deriveSlip10Ed25519PrivateKey = (
    seed: Uint8Array,
    path: string,
): Uint8Array => {
    const indices = parseSlip10Path(path)
    // `0x00 ‖ parent key ‖ big-endian index`
    const data = new Uint8Array(1 + KEY_LENGTH + INDEX_LENGTH)
    let node: Optional<Uint8Array>
    try {
        node = hmac(sha512, MASTER_HMAC_KEY, seed)
        for (const index of indices) {
            data.set(node.subarray(0, KEY_LENGTH), 1)
            new DataView(data.buffer).setUint32(1 + KEY_LENGTH, index)
            const child: Uint8Array = hmac(
                sha512,
                node.subarray(KEY_LENGTH),
                data,
            )
            node.fill(0)
            node = child
        }
        return node.slice(0, KEY_LENGTH)
    } finally {
        node?.fill(0)
        data.fill(0)
    }
}

export const slip10Ed25519Binding: Slip10Ed25519Binding = {
    deriveChildPrivateKey: deriveSlip10Ed25519PrivateKey,
    publicKeyOf: privateKey => {
        const pair = nacl.sign.keyPair.fromSeed(privateKey)
        try {
            return pair.publicKey
        } finally {
            pair.secretKey.fill(0)
        }
    },
}
