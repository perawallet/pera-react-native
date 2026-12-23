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
import { usdBucket } from '../buckets'

describe('usdBucket', () => {
    it.each([
        ['0', 'under_10'],
        ['9.999999', 'under_10'],
        ['10', '10_100'],
        ['99.99', '10_100'],
        ['100', '100_1k'],
        ['1000', '1k_10k'],
        ['9999.99', '1k_10k'],
        ['10000', 'over_10k'],
        [{ toString: () => '1e+30' }, 'over_10k'],
        [{ toString: () => '250' }, '100_1k'],
    ])('puts %s in %s', (value, bucket) => {
        expect(usdBucket(value)).toBe(bucket)
    })

    it.each([null, undefined, '', 'abc', '-3', 'NaN'])(
        'reports %s as unknown',
        value => {
            expect(usdBucket(value)).toBe('unknown')
        },
    )
})
