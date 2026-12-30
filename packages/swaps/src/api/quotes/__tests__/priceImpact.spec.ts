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
import { parsePriceImpact } from '../priceImpact'

describe('parsePriceImpact', () => {
    it.each([
        ['0.05', '5'],
        ['0.049999999999', '4.9999999999'],
        ['0.003000000000', '0.3'],
        ['0.996090000000', '99.609'],
        [0.12, '12'],
        ['-0.007128177507', '-0.7128177507'],
        ['0', '0'],
        ['0.000000000000', '0'],
        [0, '0'],
    ])('reads the fraction %j as %s percent', (raw, percent) => {
        expect(parsePriceImpact(raw)?.toString()).toBe(percent)
    })

    it.each([
        null,
        undefined,
        '',
        '   ',
        'n/a',
        'NaN',
        'Infinity',
        '-Infinity',
        Number.NaN,
        Number.POSITIVE_INFINITY,
    ])('reads %j as unknown', raw => {
        expect(parsePriceImpact(raw)).toBeNull()
    })
})
