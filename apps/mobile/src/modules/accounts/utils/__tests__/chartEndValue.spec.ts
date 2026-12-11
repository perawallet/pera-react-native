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
import { Decimal } from 'decimal.js'
import { chartEndValueOf } from '../chartEndValue'

describe('chartEndValueOf', () => {
    it('ends on the total once it has settled', () => {
        const total = new Decimal('46.45')

        expect(
            chartEndValueOf({ total, hasFiatTotal: true, isPending: false }),
        ).toBe(total)
    })

    it.each([
        ['the total is still loading', true, true],
        ['there is no fiat total', false, false],
    ])('has no end value while %s', (_, hasFiatTotal, isPending) => {
        expect(
            chartEndValueOf({
                total: new Decimal(5),
                hasFiatTotal,
                isPending,
            }),
        ).toBeNull()
    })
})
