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

import { createHash } from 'node:crypto'
import type { Argon2idParams } from '@perawallet/wallet-core-kms'

/**
 * Stand-in for `argon2idDerive`: a deterministic SHA-256 stream over the same
 * inputs, so derived keys are stable and input-sensitive without the 64 MiB
 * cost. It proves nothing about Argon2 itself; kms pins the real primitive.
 */
export const fastArgon2idDerive = async (
    message: Uint8Array,
    nonce: Uint8Array,
    params: Argon2idParams,
): Promise<Uint8Array> => {
    const out = new Uint8Array(params.outputLength)
    let block = new Uint8Array(0)
    for (let offset = 0; offset < out.length; offset += block.length) {
        block = new Uint8Array(
            createHash('sha256')
                .update(block)
                .update(nonce)
                .update(message)
                .update(
                    `${params.timeCost}/${params.memoryCost}/${params.parallelism}`,
                )
                .digest(),
        )
        out.set(block.subarray(0, out.length - offset), offset)
    }
    return out
}
