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

import { describe, test, expect, vi, afterEach } from 'vitest'
import { LONG_ADDRESS_LENGTH, truncateMiddle } from '../addresses'

afterEach(() => {
    vi.restoreAllMocks()
})

describe('utils/addresses - truncateMiddle', () => {
    test('returns original when length <= 11', () => {
        expect(truncateMiddle('')).toEqual('')
        expect(truncateMiddle('SHORT')).toEqual('SHORT')
        expect(truncateMiddle('ABCDEFGHIJK')).toEqual('ABCDEFGHIJK')
    })

    test('truncates when length > 11 (5+...+5)', () => {
        expect(truncateMiddle('ABCDEFGHIJKL')).toEqual('ABCDE...HIJKL')
        expect(truncateMiddle('ABCDEFGHIJKLMNOPQRSTUVWXYZ')).toEqual(
            'ABCDE...VWXYZ',
        )
    })

    test('uses an even split when maxLength is even', () => {
        expect(truncateMiddle('ABCDEFGHIJKLMNOPQRSTUVWXYZ', 8)).toEqual(
            'ABCD...WXYZ',
        )
    })

    test('keeps ten characters at each end at the long length', () => {
        expect(
            truncateMiddle('ABCDEFGHIJKLMNOPQRSTUVWXYZ', LONG_ADDRESS_LENGTH),
        ).toEqual('ABCDEFGHIJ...QRSTUVWXYZ')
    })
})
