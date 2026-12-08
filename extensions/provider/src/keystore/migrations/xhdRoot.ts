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
import { sha256, sha512 } from '@noble/hashes/sha2.js'

const SCALAR_LENGTH = 32
const EXTENDED_KEY_LENGTH = 64
const ROOT_LENGTH = 96

/**
 * The 96-byte XHD root (kL || kR || chainCode) for a 64-byte BIP39 seed, which
 * is what kms persists as a Universal Wallet's `hd-root-key` material.
 *
 * Byte-identical to `@algorandfoundation/xhd-wallet-api`'s `fromSeed`
 * (BIP32-Ed25519 §V.A); the provider cannot depend on that package's Node
 * `crypto` import, so the known-answer vectors in `__tests__/xhdRoot.spec.ts`
 * hold the two together. The caller zeroes the result.
 */
export const xhdRootFromSeed = (seed: Uint8Array): Uint8Array => {
    let k = sha512(seed)
    while ((k[SCALAR_LENGTH - 1] & 0b0010_0000) !== 0) {
        const next = hmac(
            sha512,
            k.subarray(0, SCALAR_LENGTH),
            k.subarray(SCALAR_LENGTH, EXTENDED_KEY_LENGTH),
        )
        k.fill(0)
        k = next
    }
    k[0] &= 0b1111_1000
    k[SCALAR_LENGTH - 1] &= 0b0111_1111
    k[SCALAR_LENGTH - 1] |= 0b0100_0000

    const chainInput = new Uint8Array(1 + seed.length)
    chainInput[0] = 0x01
    chainInput.set(seed, 1)
    const chainCode = sha256(chainInput)
    chainInput.fill(0)

    const root = new Uint8Array(ROOT_LENGTH)
    root.set(k.subarray(0, EXTENDED_KEY_LENGTH), 0)
    root.set(chainCode, EXTENDED_KEY_LENGTH)
    k.fill(0)
    chainCode.fill(0)
    return root
}

/** Compares in time independent of where the two first differ. */
export const equalBytes = (a: Uint8Array, b: Uint8Array): boolean => {
    if (a.length !== b.length) return false
    let diff = 0
    for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i]
    return diff === 0
}
