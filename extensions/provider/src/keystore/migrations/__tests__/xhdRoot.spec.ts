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

// @vitest-environment node

import { describe, expect, it } from 'vitest'
import { hex } from '@scure/base'
import { bip39SeedFromEntropy } from '../../shims/secp256k1/bip39Seed'
import { equalBytes, xhdRootFromSeed } from '../xhdRoot'

// Produced by `@algorandfoundation/xhd-wallet-api`'s `fromSeed` (and, for the
// entropy cases, `@scure/bip39`'s `mnemonicToSeedSync`), the pair kms persists
// a Universal Wallet root with.
const SEED_0_TO_63_ROOT =
    'e84320ebaf3fdb4f2c832b137200c08e235e0fa7bbd0eb1740c7063ba8a0d151da77e003398e1714a955d475b05e3e950b639503b452ec185de4229bc48739491a378704c17da31e2d05b6d121c2bb2c7d76f6ee6fa8f983e596c2d034963c57'
const ENTROPY_16_OF_4_ROOT =
    '50b21cea357b9983f0b99b131bb0b360bc397eb52389276898a703cf97134040cef1b6abc9a2fa6e6a774e1b511b4c4be321f200d6200f7e4e520d3a65fbdd5585a1dcdd7fa3eca5c6538bb954950b209a4f4a9f32bcea9d823afc00227df8d7'
const ENTROPY_32_OF_A5_ROOT =
    'c019c4e9cf9d24e842e00962ac1275e117baf16af0fe93578998ed4a4b5dda481ec656c8428d5493c8f5aaf1b8162fedbc07acc03ae31bad47f1a594b4d93a16c47314b445183a666626d0b30cbd0ec8d5eb5a7f448fd79b9e765c29f9f36cf9'

describe('xhdRootFromSeed', () => {
    it('matches the reference fromSeed for a raw seed', () => {
        const seed = Uint8Array.from({ length: 64 }, (_, i) => i)

        expect(hex.encode(xhdRootFromSeed(seed))).toBe(SEED_0_TO_63_ROOT)
    })

    it.each([
        ['16-byte', new Uint8Array(16).fill(4), ENTROPY_16_OF_4_ROOT],
        ['32-byte', new Uint8Array(32).fill(0xa5), ENTROPY_32_OF_A5_ROOT],
    ])(
        'reproduces the root kms stores for %s entropy',
        async (_label, entropy, expected) => {
            const seed = await bip39SeedFromEntropy(
                globalThis.crypto.subtle,
                entropy,
            )

            expect(hex.encode(xhdRootFromSeed(seed))).toBe(expected)
        },
    )
})

describe('equalBytes', () => {
    it('tells equal, different and differently sized arrays apart', () => {
        expect(equalBytes(Uint8Array.of(1, 2), Uint8Array.of(1, 2))).toBe(true)
        expect(equalBytes(Uint8Array.of(1, 2), Uint8Array.of(1, 3))).toBe(false)
        expect(equalBytes(Uint8Array.of(1, 2), Uint8Array.of(1))).toBe(false)
    })
})
