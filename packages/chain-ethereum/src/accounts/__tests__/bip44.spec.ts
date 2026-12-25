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
import { assertEthereumBip44PathMatches } from '../bip44'

const DETAILS = { account: 2, keyIndex: 7 }

describe('assertEthereumBip44PathMatches', () => {
    it.each([["m/44'/60'/2'/0/7"], ["44'/60'/2'/0/7"], ['m/44h/60h/2h/0/7']])(
        'accepts %s at the account coordinates',
        path => {
            expect(() =>
                assertEthereumBip44PathMatches(path, DETAILS),
            ).not.toThrow()
        },
    )

    it.each([["m/44'/60'/3'/0/7"], ["m/44'/60'/2'/1/7"], ["m/44'/60'/2'/0/8"]])(
        'rejects %s as a mismatch',
        path => {
            expect(() => assertEthereumBip44PathMatches(path, DETAILS)).toThrow(
                expect.objectContaining({ reason: 'mismatch' }),
            )
        },
    )

    it.each([
        ["m/44'/283'/2'/0/7", 'another coin type'],
        ["m/49'/60'/2'/0/7", 'another purpose'],
        ["m/44'/60'/2/0/7", 'an unhardened account'],
        ["m/44'/60'/2'/0'/7", 'a hardened change'],
        ["m/44'/60'/2'/0", 'a missing segment'],
        ["m/44'/60'/2'/0/7/1", 'an extra segment'],
        ["m/44'/60'/-2'/0/7", 'a negative account'],
    ])('rejects %s (%s) as malformed', path => {
        expect(() => assertEthereumBip44PathMatches(path, DETAILS)).toThrow(
            expect.objectContaining({ reason: 'malformed', hdPath: path }),
        )
    })
})
