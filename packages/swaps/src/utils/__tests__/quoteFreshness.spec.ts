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

import { describe, it, expect } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    isQuoteFresh,
    pickRefreshedQuote,
    SWAP_QUOTE_TTL_MS,
} from '../quoteFreshness'

import type { Nullable } from '@perawallet/wallet-core-shared'
import type { SwapQuote } from '../../models'
import { makeSwapQuote } from '../../__tests__/swapQuoteFixture'

const quote = (
    fetchedAt?: number,
    expiresAt: Nullable<number> = null,
): SwapQuote => ({ fetchedAt, expiresAt }) as SwapQuote

describe('isQuoteFresh', () => {
    it('accepts a quote younger than the TTL', () => {
        expect(isQuoteFresh(quote(10_000), 10_000 + SWAP_QUOTE_TTL_MS)).toBe(
            true,
        )
    })

    it('rejects a quote older than the TTL', () => {
        expect(
            isQuoteFresh(quote(10_000), 10_000 + SWAP_QUOTE_TTL_MS + 1),
        ).toBe(false)
    })

    it('rejects a quote that was never stamped', () => {
        // A quote without fetchedAt predates the freshness contract — treat
        // it as stale so it can never slip past the confirm-time guard.
        expect(isQuoteFresh(quote(undefined), 10_000)).toBe(false)
    })

    it('rejects a quote the router has already expired', () => {
        expect(isQuoteFresh(quote(10_000, 15_000), 15_000)).toBe(false)
        expect(isQuoteFresh(quote(10_000, 15_000), 14_999)).toBe(true)
    })
})

describe('pickRefreshedQuote', () => {
    const NOW = 100_000
    const LIMITS = { high: 5, usdLoss: 5 }
    const confirmed = makeSwapQuote({
        provider: 'xo',
        amountOut: new Decimal('1200'),
        minimumAmountOut: new Decimal('1190'),
        fetchedAt: NOW - 50_000,
    })
    const offer = (overrides: Partial<SwapQuote> = {}) =>
        makeSwapQuote({
            quoteId: 'quote-2',
            provider: 'xo',
            amountOut: new Decimal('1200'),
            minimumAmountOut: new Decimal('1190'),
            fetchedAt: NOW,
            ...overrides,
        })

    it('takes a same-provider fresh offer whose floor equals the confirmed floor', () => {
        const picked = pickRefreshedQuote(confirmed, [offer()], LIMITS, NOW)

        expect(picked?.quoteId).toBe('quote-2')
    })

    it('takes an offer whose floor beats the confirmed floor', () => {
        const better = offer({ minimumAmountOut: new Decimal('1195') })

        expect(pickRefreshedQuote(confirmed, [better], LIMITS, NOW)).toBe(
            better,
        )
    })

    it('skips another provider and a stale offer', () => {
        const other = offer({ provider: 'tinyman' })
        const stale = offer({ fetchedAt: NOW - SWAP_QUOTE_TTL_MS - 1 })

        expect(
            pickRefreshedQuote(confirmed, [other, stale], LIMITS, NOW),
        ).toBeNull()
    })

    it('rejects a floor below the confirmed one even when the amount out is higher', () => {
        const lowFloor = offer({
            amountOut: new Decimal('1300'),
            minimumAmountOut: new Decimal('1189'),
        })

        expect(
            pickRefreshedQuote(confirmed, [lowFloor], LIMITS, NOW),
        ).toBeNull()
    })

    it('uses the amount out as the floor when there is no minimum', () => {
        const noMinimum = makeSwapQuote({
            provider: 'xo',
            amountOut: new Decimal('1000'),
            minimumAmountOut: null,
            fetchedAt: NOW - 50_000,
        })

        expect(
            pickRefreshedQuote(
                noMinimum,
                [
                    offer({
                        amountOut: new Decimal('999'),
                        minimumAmountOut: null,
                    }),
                ],
                LIMITS,
                NOW,
            ),
        ).toBeNull()
        expect(
            pickRefreshedQuote(
                noMinimum,
                [
                    offer({
                        amountOut: new Decimal('1000'),
                        minimumAmountOut: null,
                    }),
                ],
                LIMITS,
                NOW,
            ),
        ).not.toBeNull()
    })

    it('refuses an offer with no minimum when the confirmed quote had one', () => {
        const unguarded = offer({
            amountOut: new Decimal('1300'),
            minimumAmountOut: null,
        })

        expect(
            pickRefreshedQuote(confirmed, [unguarded], LIMITS, NOW),
        ).toBeNull()
    })

    it('chooses the highest amount out among qualifying offers', () => {
        const first = offer({ quoteId: 'first' })
        const higher = offer({
            quoteId: 'higher',
            amountOut: new Decimal('1250'),
        })
        const unsafe = offer({
            quoteId: 'unsafe',
            amountOut: new Decimal('1300'),
            minimumAmountOut: new Decimal('1189'),
        })

        expect(
            pickRefreshedQuote(confirmed, [first, unsafe, higher], LIMITS, NOW),
        ).toBe(higher)
    })

    const feeOf = (kind: 'pera' | 'provider' | 'network', amount: string) => ({
        kind,
        asset: confirmed.request.sourceAsset,
        amount: new Decimal(amount),
        usdValue: null,
    })

    it.each(['pera', 'provider'] as const)(
        'refuses an offer with a better floor and a higher %s fee',
        kind => {
            const dearer = offer({
                minimumAmountOut: new Decimal('1195'),
                fees: [feeOf(kind, '1')],
            })

            expect(
                pickRefreshedQuote(confirmed, [dearer], LIMITS, NOW),
            ).toBeNull()
        },
    )

    it('takes an offer with a higher network fee', () => {
        const busier = offer({ fees: [feeOf('network', '9000')] })

        expect(pickRefreshedQuote(confirmed, [busier], LIMITS, NOW)).toBe(
            busier,
        )
    })

    it("picks the provider's offer that doesn't charge more", () => {
        const dearer = offer({
            quoteId: 'dearer',
            amountOut: new Decimal('1300'),
            fees: [feeOf('provider', '1')],
        })
        const same = offer({ quoteId: 'same' })

        expect(pickRefreshedQuote(confirmed, [dearer, same], LIMITS, NOW)).toBe(
            same,
        )
    })

    it('keeps the first qualifying offer when amounts are equal', () => {
        const first = offer({ quoteId: 'first' })
        const second = offer({ quoteId: 'second' })

        expect(
            pickRefreshedQuote(confirmed, [first, second], LIMITS, NOW),
        ).toBe(first)
    })

    const NO_USD_VALUES = { amountInUsdValue: null, amountOutUsdValue: null }
    const losing = (percent: number) => ({
        amountInUsdValue: '100',
        amountOutUsdValue: String(100 - percent),
    })
    const pickFor = (
        confirmedValues: Partial<SwapQuote>,
        offered: Partial<SwapQuote>,
        limits = LIMITS,
    ) =>
        pickRefreshedQuote(
            { ...confirmed, ...confirmedValues },
            [offer(offered)],
            limits,
            NOW,
        )

    it.each<[string, Partial<SwapQuote>, Partial<SwapQuote>]>([
        ['unknown both times', NO_USD_VALUES, NO_USD_VALUES],
        ['with the same ticked USD loss', losing(8), losing(8)],
        ['with a smaller USD loss than ticked', losing(8), losing(6)],
    ])('takes an offer %s', (_, confirmedValues, offered) => {
        expect(pickFor(confirmedValues, offered)?.quoteId).toBe('quote-2')
    })

    it.each<[string, Partial<SwapQuote>, Partial<SwapQuote>]>([
        ['whose small USD loss passed the limit', losing(1), losing(6)],
        ['whose ticked USD loss got worse', losing(6), losing(8)],
        ['whose ticked USD loss turned unknown', losing(6), NO_USD_VALUES],
        [
            'whose ticked USD loss became a price impact',
            losing(8),
            { priceImpact: new Decimal('6') },
        ],
    ])('rejects an offer %s', (_, confirmedValues, offered) => {
        expect(pickFor(confirmedValues, offered)).toBeNull()
    })

    it('follows the USD loss limit, not the price impact one', () => {
        const raised = { high: 5, usdLoss: 8 }
        const lowered = { high: 5, usdLoss: 3 }

        expect(pickFor(losing(1), losing(6), raised)).not.toBeNull()
        expect(pickFor(losing(1), losing(4), lowered)).toBeNull()
    })

    it('follows the price impact limit, not the USD loss one', () => {
        const impactOf = (percent: string) => ({
            priceImpact: new Decimal(percent),
        })
        const raised = { high: 5, usdLoss: 8 }
        const lowered = { high: 5, usdLoss: 3 }

        expect(pickFor(impactOf('1'), impactOf('6'), raised)).toBeNull()
        expect(pickFor(impactOf('1'), impactOf('4'), lowered)).not.toBeNull()
    })

    it.each([
        ['turned very high', '1', '6'],
        ['turned unknown', '1', null],
        ['got worse', '6', '8'],
    ])(
        'rejects an offer whose price impact %s',
        (_, confirmedImpact, offered) => {
            const picked = pickRefreshedQuote(
                { ...confirmed, priceImpact: new Decimal(confirmedImpact) },
                [
                    offer(
                        offered === null
                            ? NO_USD_VALUES
                            : { priceImpact: new Decimal(offered) },
                    ),
                ],
                LIMITS,
                NOW,
            )

            expect(picked).toBeNull()
        },
    )
})
