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

const quoteWith = (
    priceImpact: string | null,
    [amountInUsdValue, amountOutUsdValue]: [string | null, string | null] = [
        null,
        null,
    ],
) => ({
    priceImpact: priceImpact === null ? null : new Decimal(priceImpact),
    amountInUsdValue,
    amountOutUsdValue,
})
const veryHigh = (percent: string): PriceImpactWarning => ({
    kind: 'very-high',
    percent: new Decimal(percent),
})
const usdLoss = (percent: string): PriceImpactWarning => ({
    kind: 'usd-loss',
    percent: new Decimal(percent),
})
const UNKNOWN: PriceImpactWarning = { kind: 'unknown' }

const LIMITS = { high: 5, usdLoss: 5 }

describe('priceImpactWarningOf', () => {
    it.each([
        ['6', 'very-high'],
        ['4', null],
    ])(
        'judges an impact of %s%% by the price impact limit alone',
        (impact, kind) => {
            for (const usdLoss of [1, 10]) {
                const warning = priceImpactWarningOf(quoteWith(impact), {
                    high: 5,
                    usdLoss,
                })

                expect(warning?.kind ?? null).toBe(kind)
            }
        },
    )

    it.each([
        [8, null],
        [6, 'usd-loss'],
        [3, 'usd-loss'],
    ])(
        'judges a USD loss of 6 by a loss limit of %s alone',
        (usdLoss, kind) => {
            const quote = quoteWith(null, ['100', '94'])

            for (const high of [1, 10]) {
                const warning = priceImpactWarningOf(quote, { high, usdLoss })

                expect(warning?.kind ?? null).toBe(kind)
            }
        },
    )

    it.each(['0', '-12', '0.3', '4.999999'])(
        'asks for nothing at %s%%',
        impact => {
            expect(priceImpactWarningOf(quoteWith(impact), LIMITS)).toBeNull()
        },
    )

    it.each(['5', '99.6'])('calls %s%% very high', impact => {
        expect(priceImpactWarningOf(quoteWith(impact), LIMITS)).toEqual(
            veryHigh(impact),
        )
    })

    it('calls a missing impact unknown, not zero', () => {
        expect(priceImpactWarningOf(quoteWith(null), LIMITS)).toEqual(UNKNOWN)
    })

    it('asks for nothing on a small USD loss with no price impact', () => {
        const quote = quoteWith(null, ['100', '95.001'])

        expect(priceImpactWarningOf(quote, LIMITS)).toBeNull()
    })

    it.each([
        ['95', '5'],
        ['80', '20'],
    ])('reports the loss on receiving %s for 100 USD', (received, loss) => {
        const quote = quoteWith(null, ['100', received])

        expect(priceImpactWarningOf(quote, LIMITS)).toEqual(usdLoss(loss))
    })

    it.each<[string | null, string | null]>([
        [null, '95'],
        ['100', null],
    ])('is unknown with USD values %s and %s', (paid, received) => {
        const quote = quoteWith(null, [paid, received])

        expect(priceImpactWarningOf(quote, LIMITS)).toEqual(UNKNOWN)
    })

    it('reads the price impact alone when there is one', () => {
        expect(
            priceImpactWarningOf(quoteWith('0.3', ['100', '50']), LIMITS),
        ).toBeNull()
        expect(
            priceImpactWarningOf(quoteWith('12', ['100', '100']), LIMITS),
        ).toEqual(veryHigh('12'))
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
        ['no warning after a high impact', veryHigh('12'), null],
        ['no warning after a USD loss', usdLoss('12'), null],
        ['no warning after unknown', UNKNOWN, null],
        ['the same USD loss', usdLoss('12'), usdLoss('12')],
        ['a lower USD loss', usdLoss('12'), usdLoss('8')],
        [
            'a USD loss change too small to show',
            usdLoss('12.001'),
            usdLoss('12.004'),
        ],
    ])('covers %s', (_, confirmed, next) => {
        expect(isPriceImpactWarningCovered(confirmed, next)).toBe(true)
    })

    it.each<[string, PriceImpactWarning | null, PriceImpactWarning]>([
        ['a worse impact', veryHigh('12'), veryHigh('12.01')],
        ['a warning nothing was confirmed for', null, veryHigh('6')],
        ['an unknown impact nothing was confirmed for', null, UNKNOWN],
        ['unknown after a known figure', veryHigh('50'), UNKNOWN],
        ['a figure after unknown', UNKNOWN, veryHigh('6')],
        ['a worse USD loss', usdLoss('12'), usdLoss('12.01')],
        ['a USD loss nothing was confirmed for', null, usdLoss('6')],
        ['a USD loss after an impact', veryHigh('50'), usdLoss('6')],
        ['an impact after a USD loss', usdLoss('50'), veryHigh('6')],
        ['unknown after a USD loss', usdLoss('50'), UNKNOWN],
        ['a USD loss after unknown', UNKNOWN, usdLoss('6')],
    ])('does not cover %s', (_, confirmed, next) => {
        expect(isPriceImpactWarningCovered(confirmed, next)).toBe(false)
    })
})
