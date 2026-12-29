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

import { describe, expect, test } from 'vitest'
import { assertAlgorandBip44PathMatches } from '../bip44'
import {
    InvalidHdPathError,
    type HdIndex,
} from '@perawallet/wallet-core-accounts'

const details: HdIndex = { account: 0, keyIndex: 3 }

describe('assertAlgorandBip44PathMatches', () => {
    test('does not throw on match', () => {
        expect(() =>
            assertAlgorandBip44PathMatches("m/44'/283'/0'/0/3", details),
        ).not.toThrow()
    })

    test('throws mismatch error when coordinates differ', () => {
        try {
            assertAlgorandBip44PathMatches("m/44'/283'/0'/0/99", details)
            throw new Error('expected throw')
        } catch (error) {
            expect(error).toBeInstanceOf(InvalidHdPathError)
            expect((error as InvalidHdPathError).reason).toBe('mismatch')
        }
    })

    test.each([
        ['nope', 'not a path'],
        ["m/44'/60'/0'/0/3", 'another coin type'],
        ["m/49'/283'/0'/0/3", 'another purpose'],
        ["m/44'/283'/0/0/3", 'an unhardened account'],
    ])('throws malformed error for %s (%s)', path => {
        expect(() => assertAlgorandBip44PathMatches(path, details)).toThrow(
            expect.objectContaining({ reason: 'malformed' }),
        )
    })
})
