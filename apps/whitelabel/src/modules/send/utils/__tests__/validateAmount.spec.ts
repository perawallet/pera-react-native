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
import { validateAmount } from '../validateAmount'

const SPENDABLE = new Decimal('12.34')

describe('validateAmount', () => {
    it('reports an empty amount', () => {
        expect(validateAmount(undefined, SPENDABLE, 2)).toBe('empty')
    })

    it('reports a zero amount', () => {
        expect(validateAmount(new Decimal(0), SPENDABLE, 2)).toBe('zero')
    })

    it('reports more decimals than the asset has', () => {
        expect(validateAmount(new Decimal('1.001'), SPENDABLE, 2)).toBe(
            'tooManyDecimals',
        )
    })

    it('reports one base unit over the spendable balance', () => {
        expect(
            validateAmount(SPENDABLE.plus(new Decimal('1e-2')), SPENDABLE, 2),
        ).toBe('exceedsSpendable')
    })

    it('accepts exactly the spendable balance', () => {
        expect(validateAmount(SPENDABLE, SPENDABLE, 2)).toBeNull()
    })

    it('keeps one base unit of an 18-decimal asset without float loss', () => {
        const oneWei = new Decimal('0.000000000000000001')

        expect(validateAmount(oneWei, new Decimal('1'), 18)).toBeNull()
        expect(
            validateAmount(new Decimal('1').plus(oneWei), new Decimal('1'), 18),
        ).toBe('exceedsSpendable')
    })
})
