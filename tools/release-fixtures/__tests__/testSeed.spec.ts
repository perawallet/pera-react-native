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

import { describe, expect, it } from 'vitest'
import algosdk from 'algosdk'
import { TEST_SEED_ALGO25_MNEMONIC, TEST_SEED_ENTROPY_HEX } from '../testSeed'

describe('testSeed', () => {
    it('pins the algo25 phrase to the entropy read as an Ed25519 seed', () => {
        const entropy = Uint8Array.from(
            Buffer.from(TEST_SEED_ENTROPY_HEX, 'hex'),
        )

        expect(algosdk.mnemonicFromSeed(entropy)).toBe(
            TEST_SEED_ALGO25_MNEMONIC,
        )
    })
})
