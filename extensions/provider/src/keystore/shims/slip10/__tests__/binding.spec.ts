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
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { InvalidKeyDataError } from '@algorandfoundation/keystore-core'
import {
    deriveSlip10Ed25519PrivateKey,
    parseSlip10Path,
    slip10Ed25519Binding,
} from '../binding'

// Every HMAC input and output, captured to check none outlives the derivation.
const messages = vi.hoisted((): Uint8Array[] => [])
const digests = vi.hoisted((): Uint8Array[] => [])

vi.mock('@noble/hashes/hmac.js', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@noble/hashes/hmac.js')>()
    return {
        ...actual,
        hmac: (...args: Parameters<typeof actual.hmac>) => {
            const digest = actual.hmac(...args)
            messages.push(args[2])
            digests.push(digest)
            return digest
        },
    }
})

// SLIP-0010, ed25519 test vectors 1 and 2. The published public keys carry a
// `00` prefix, stripped here.
const VECTOR_1_SEED = '000102030405060708090a0b0c0d0e0f'
const VECTOR_2_SEED =
    'fffcf9f6f3f0edeae7e4e1dedbd8d5d2cfccc9c6c3c0bdbab7b4b1aeaba8a5a29f9c999693908d8a8784817e7b7875726f6c696663605d5a5754514e4b484542'

const VECTORS: [string, string, string, string][] = [
    [
        VECTOR_1_SEED,
        'm',
        '2b4be7f19ee27bbf30c667b642d5f4aa69fd169872f8fc3059c08ebae2eb19e7',
        'a4b2856bfec510abab89753fac1ac0e1112364e7d250545963f135f2a33188ed',
    ],
    [
        VECTOR_1_SEED,
        "m/0'",
        '68e0fe46dfb67e368c75379acec591dad19df3cde26e63b93a8e704f1dade7a3',
        '8c8a13df77a28f3445213a0f432fde644acaa215fc72dcdf300d5efaa85d350c',
    ],
    [
        VECTOR_1_SEED,
        "m/0'/1'",
        'b1d0bad404bf35da785a64ca1ac54b2617211d2777696fbffaf208f746ae84f2',
        '1932a5270f335bed617d5b935c80aedb1a35bd9fc1e31acafd5372c30f5c1187',
    ],
    [
        VECTOR_1_SEED,
        "m/0'/1'/2'",
        '92a5b23c0b8a99e37d07df3fb9966917f5d06e02ddbd909c7e184371463e9fc9',
        'ae98736566d30ed0e9d2f4486a64bc95740d89c7db33f52121f8ea8f76ff0fc1',
    ],
    [
        VECTOR_1_SEED,
        "m/0'/1'/2'/2'",
        '30d1dc7e5fc04c31219ab25a27ae00b50f6fd66622f6e9c913253d6511d1e662',
        '8abae2d66361c879b900d204ad2cc4984fa2aa344dd7ddc46007329ac76c429c',
    ],
    [
        VECTOR_1_SEED,
        "m/0'/1'/2'/2'/1000000000'",
        '8f94d394a8e8fd6b1bc2f3f49f5c47e385281d5c17e65324b0f62483e37e8793',
        '3c24da049451555d51a7014a37337aa4e12d41e485abccfa46b47dfb2af54b7a',
    ],
    [
        VECTOR_2_SEED,
        'm',
        '171cb88b1b3c1db25add599712e36245d75bc65a1a5c9e18d76f9f2b1eab4012',
        '8fe9693f8fa62a4305a140b9764c5ee01e455963744fe18204b4fb948249308a',
    ],
    [
        VECTOR_2_SEED,
        "m/0'",
        '1559eb2bbec5790b0c65d8693e4d0875b1747f4970ae8b650486ed7470845635',
        '86fab68dcb57aa196c77c5f264f215a112c22a912c10d123b0d03c3c28ef1037',
    ],
    [
        VECTOR_2_SEED,
        "m/0'/2147483647'",
        'ea4f5bfe8694d8bb74b7b59404632fd5968b774ed545e810de9c32a4fb4192f4',
        '5ba3b9ac6e90e83effcd25ac4e58a1365a9e35a3d3ae5eb07b9e4d90bcf7506d',
    ],
    [
        VECTOR_2_SEED,
        "m/0'/2147483647'/1'",
        '3757c7577170179c7868353ada796c839135b3d30554bbb74a4b1e4a5a58505c',
        '2e66aa57069c86cc18249aecf5cb5a9cebbfd6fadeab056254763874a9352b45',
    ],
    [
        VECTOR_2_SEED,
        "m/0'/2147483647'/1'/2147483646'",
        '5837736c89570de861ebc173b1086da4f505d4adb387c6a1b1342d5e4ac9ec72',
        'e33c0f7d81d843c572275f287498e8d408654fdf0d1e065b84e2e6f157aab09b',
    ],
    [
        VECTOR_2_SEED,
        "m/0'/2147483647'/1'/2147483646'/2'",
        '551d333177df541ad876a60ea71f00447931c0a9da16f227c11ea080d7391b8d',
        '47150c75db263559a70d5778bf36abbab30fb061ad69f69ece61a72b0cfa4fc0',
    ],
]

const BAD_PATHS = [
    'm/0',
    "m/44'/501'/0'/0",
    "m/44/501'/0'/0'",
    'm/44h/501h',
    "m//0'",
    "44'/501'",
    "m/2147483648'",
]

const isZero = (bytes: Uint8Array): boolean => bytes.every(b => b === 0)

describe('deriveSlip10Ed25519PrivateKey', () => {
    beforeEach(() => {
        messages.length = 0
        digests.length = 0
    })

    test.each(VECTORS)(
        'matches the SLIP-0010 vector for seed %s at %s',
        (seed, path, privateKey, publicKey) => {
            const key = deriveSlip10Ed25519PrivateKey(hexToBytes(seed), path)

            expect(bytesToHex(key)).toBe(privateKey)
            expect(bytesToHex(slip10Ed25519Binding.publicKeyOf(key))).toBe(
                publicKey,
            )
        },
    )

    test('zeroes every node and input it creates and leaves the seed to its owner', () => {
        const seed = hexToBytes(VECTOR_1_SEED)

        const key = deriveSlip10Ed25519PrivateKey(seed, "m/44'/501'/0'/0'")

        // m plus four path segments
        expect(digests).toHaveLength(5)
        expect(digests.every(isZero)).toBe(true)
        // The master step reads the seed, each child step a parent private key.
        const [masterInput, ...childInputs] = messages
        expect(masterInput).toBe(seed)
        expect(childInputs).toHaveLength(4)
        expect(childInputs.every(isZero)).toBe(true)
        expect(isZero(key)).toBe(false)
        expect(bytesToHex(seed)).toBe(VECTOR_1_SEED)
    })

    test.each(BAD_PATHS)('refuses the path %s', path => {
        expect(() => parseSlip10Path(path)).toThrow(InvalidKeyDataError)
        expect(() =>
            deriveSlip10Ed25519PrivateKey(hexToBytes(VECTOR_1_SEED), path),
        ).toThrow(InvalidKeyDataError)
        expect(digests).toHaveLength(0)
    })
})
