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
import { Decimal } from 'decimal.js'
import type { SwapFee, SwapQuote } from '../../models'
import type { SwapSourceCost } from '../../chain-adapter'
import {
    chargesHigherFee,
    peraFeeInSourceAsset,
    swapFeeOf,
    swapNetworkFeeSharePercent,
    swapNetworkFeeUsd,
} from '../swapFees'

const SOURCE = { chainId: 'fake-a', networkId: 'main', assetId: 'native' }

const quoteWith = (fees: Partial<SwapFee>[]): SwapQuote =>
    ({
        request: { sourceAsset: SOURCE },
        fees,
    }) as unknown as SwapQuote

describe('swapFeeOf', () => {
    const ALGO_SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const
    const ETH_SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const
    const quote = quoteWith([
        {
            kind: 'network',
            asset: { ...ETH_SCOPE, assetId: 'native' },
            amount: new Decimal(1),
        },
        {
            kind: 'network',
            asset: { ...ALGO_SCOPE, assetId: '0' },
            amount: new Decimal(2),
        },
    ])

    test('returns the first fee of a kind', () => {
        expect(swapFeeOf(quote, 'network')?.amount).toEqual(new Decimal(1))
    })

    test('with a scope, returns the first fee charged there', () => {
        expect(swapFeeOf(quote, 'network', ALGO_SCOPE)?.amount).toEqual(
            new Decimal(2),
        )
    })
})

describe('peraFeeInSourceAsset', () => {
    test('returns the Pera fee charged in the source asset', () => {
        const quote = quoteWith([
            { kind: 'network', asset: SOURCE, amount: new Decimal(1000) },
            { kind: 'pera', asset: SOURCE, amount: new Decimal(3000) },
        ])

        expect(peraFeeInSourceAsset(quote)).toEqual(new Decimal(3000))
    })

    test('is zero when the Pera fee is charged in another asset', () => {
        const quote = quoteWith([
            {
                kind: 'pera',
                asset: { ...SOURCE, assetId: '31566704' },
                amount: new Decimal(3000),
            },
        ])

        expect(peraFeeInSourceAsset(quote)).toEqual(new Decimal(0))
    })

    test('is zero when the quote carries no Pera fee', () => {
        expect(peraFeeInSourceAsset(quoteWith([]))).toEqual(new Decimal(0))
    })
})

describe('chargesHigherFee', () => {
    const OTHER = { ...SOURCE, assetId: '31566704' }
    const pera = (amount: string, asset = SOURCE): Partial<SwapFee> => ({
        kind: 'pera',
        asset,
        amount: new Decimal(amount),
    })
    const provider = (amount: string): Partial<SwapFee> => ({
        kind: 'provider',
        asset: SOURCE,
        amount: new Decimal(amount),
    })
    const network = (amount: string): Partial<SwapFee> => ({
        kind: 'network',
        asset: SOURCE,
        amount: new Decimal(amount),
    })

    test.each<[string, Partial<SwapFee>[], Partial<SwapFee>[], boolean]>([
        ['equal fees', [pera('30')], [pera('30')], false],
        ['a Pera fee one unit higher', [pera('30')], [pera('31')], true],
        [
            'a provider fee one unit higher',
            [provider('30')],
            [provider('31')],
            true,
        ],
        ['a lower fee', [pera('30')], [pera('29')], false],
        ['a fee that is gone', [pera('30')], [], false],
        ['a fee that appears', [], [provider('1')], true],
        ['a zero fee that appears', [], [provider('0')], false],
        [
            'the same kind in another asset',
            [pera('30')],
            [pera('1', OTHER)],
            true,
        ],
        [
            'a fee moving from provider to Pera',
            [provider('30')],
            [pera('30')],
            true,
        ],
        [
            'two entries of one kind that sum higher',
            [pera('30')],
            [pera('20'), pera('11')],
            true,
        ],
        [
            'two entries of one kind that sum equal',
            [pera('30')],
            [pera('20'), pera('10')],
            false,
        ],
        [
            'one unit higher beyond 2^53',
            [pera('100000000000000000000000')],
            [pera('100000000000000000000001')],
            true,
        ],
        [
            'a higher network fee',
            [pera('30'), network('1000')],
            [pera('30'), network('9000')],
            false,
        ],
    ])('judges %s', (_, confirmed, offer, expected) => {
        expect(chargesHigherFee(quoteWith(confirmed), quoteWith(offer))).toBe(
            expected,
        )
    })
})

describe('swapNetworkFeeUsd', () => {
    const SCOPE = { chainId: 'ethereum', networkId: 'mainnet' } as const
    // 10^15 base units of an 18-decimal coin = 0.001; the ceiling is twice that.
    const SOURCE_COST = {
        networkFee: new Decimal(2).mul(new Decimal(10).pow(15)),
        expectedNetworkFee: new Decimal(10).pow(15),
        nativeDecimals: 18,
    } as unknown as SwapSourceCost
    const quotedAt = (usdValue: string | null) =>
        quoteWith([
            {
                kind: 'network',
                asset: { ...SCOPE, assetId: 'native' },
                amount: new Decimal(1),
                usdValue,
            },
        ])

    test("prefers the router's own fee when the quote carries one", () => {
        expect(
            swapNetworkFeeUsd({
                quote: quotedAt('0.31'),
                scope: SCOPE,
                sourceCost: SOURCE_COST,
                nativeUsdPrice: new Decimal(3000),
            }),
        ).toEqual(new Decimal('0.31'))
    })

    test('values the expected estimate, not the ceiling, without one', () => {
        expect(
            swapNetworkFeeUsd({
                quote: quotedAt(null),
                scope: SCOPE,
                sourceCost: SOURCE_COST,
                nativeUsdPrice: new Decimal(3000),
            }),
        ).toEqual(new Decimal(3))
    })

    test.each([
        ['no estimate', null, new Decimal(3000)],
        ['no native price', SOURCE_COST, undefined],
        ['a zero native price', SOURCE_COST, new Decimal(0)],
    ])('is null without a router fee and with %s', (_, sourceCost, price) => {
        expect(
            swapNetworkFeeUsd({
                quote: quotedAt(null),
                scope: SCOPE,
                sourceCost,
                nativeUsdPrice: price,
            }),
        ).toBeNull()
    })
})

describe('swapNetworkFeeSharePercent', () => {
    const quoteWorth = (amountInUsdValue: string | null) =>
        ({ amountInUsdValue }) as unknown as SwapQuote

    test("gives the fee as a percent of the swap's value", () => {
        expect(
            swapNetworkFeeSharePercent(quoteWorth('4'), new Decimal(1)),
        ).toEqual(new Decimal(25))
    })

    test.each([null, '0'])('is null for a swap worth %s', value => {
        expect(
            swapNetworkFeeSharePercent(quoteWorth(value), new Decimal(1)),
        ).toBeNull()
    })
})
