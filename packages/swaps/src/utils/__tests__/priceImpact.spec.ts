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
import {
    isPriceImpactWarningCovered,
    priceImpactWarningOf,
    type PriceImpactWarning,
} from '../priceImpact'

const quoteWith = (priceImpact: string | null) => ({
    priceImpact: priceImpact === null ? null : new Decimal(priceImpact),
})
const veryHigh = (percent: string): PriceImpactWarning => ({
    kind: 'very-high',
    percent: new Decimal(percent),
})
const UNKNOWN: PriceImpactWarning = { kind: 'unknown' }

describe('priceImpactWarningOf', () => {
    it.each(['0', '-12', '0.3', '4.999999'])(
        'asks for nothing at %s%%',
        impact => {
            expect(priceImpactWarningOf(quoteWith(impact), 5)).toBeNull()
        },
    )

    it.each(['5', '99.6'])('calls %s%% very high', impact => {
        expect(priceImpactWarningOf(quoteWith(impact), 5)).toEqual(
            veryHigh(impact),
        )
    })

    it('calls a missing impact unknown, not zero', () => {
        expect(priceImpactWarningOf(quoteWith(null), 5)).toEqual(UNKNOWN)
    })
})

describe('isPriceImpactWarningCovered', () => {
    it.each<[string, PriceImpactWarning | null, PriceImpactWarning | null]>([
        ['no warning needs no confirmation', null, null],
        ['a better quote that needs none', veryHigh('12'), null],
        ['the same impact', veryHigh('12'), veryHigh('12')],
        ['a lower impact', veryHigh('12'), veryHigh('8')],
        ['a change too small to show', veryHigh('12.001'), veryHigh('12.004')],
        ['unknown again', UNKNOWN, UNKNOWN],
    ])('covers %s', (_, confirmed, next) => {
        expect(isPriceImpactWarningCovered(confirmed, next)).toBe(true)
    })

    it.each<[string, PriceImpactWarning | null, PriceImpactWarning]>([
        ['a worse impact', veryHigh('12'), veryHigh('12.01')],
        ['a warning nothing was confirmed for', null, veryHigh('6')],
        ['an unknown impact nothing was confirmed for', null, UNKNOWN],
        ['unknown after a known figure', veryHigh('50'), UNKNOWN],
        ['a figure after unknown', UNKNOWN, veryHigh('6')],
    ])('does not cover %s', (_, confirmed, next) => {
        expect(isPriceImpactWarningCovered(confirmed, next)).toBe(false)
    })
})
