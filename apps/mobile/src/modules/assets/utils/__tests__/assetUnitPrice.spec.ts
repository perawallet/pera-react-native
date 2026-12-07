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

import { describe, it, expect, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { AssetRef } from '@perawallet/wallet-core-chain-contract'
import type { AssetFiatConverter } from '../../hooks/useAssetListFiatConverter'
import { toAssetUnitPrice } from '../assetUnitPrice'

const REF: AssetRef = { chainId: 'algorand', assetId: '31566704' }

// Doubles the USD price into "EUR", so the result shows conversion happened.
const toEur: AssetFiatConverter = (_ref, usdPrice, amount) => ({
    displayCurrency: 'EUR',
    value: usdPrice ? amount.mul(usdPrice).mul(2) : null,
})

const priceOf = (
    usdPrice: Decimal | null,
    usdChange24hPercent: Decimal | null = null,
    convertFiat: AssetFiatConverter = toEur,
) =>
    toAssetUnitPrice({
        convertFiat,
        ref: REF,
        usdPrice,
        usdChange24hPercent,
    })

describe('toAssetUnitPrice', () => {
    it.each([
        ['missing', null],
        ['zero', new Decimal(0)],
    ])('is null for a %s price', (_label, usdPrice) => {
        expect(priceOf(usdPrice, new Decimal(3))).toBeNull()
    })

    it.each([
        ['unknown', null],
        ['zero', new Decimal(0)],
    ])('is null when the price converts to a %s value', (_label, value) => {
        const convertFiat = vi.fn(() => ({ displayCurrency: 'EUR', value }))

        expect(priceOf(new Decimal(1), null, convertFiat)).toBeNull()
    })

    it('is null for a price that would render as zero at unit-price precision', () => {
        const price = priceOf(new Decimal('1.2e-9'), new Decimal(3))

        expect(price).toBeNull()
    })

    it('keeps the smallest price the unit-price format can show', () => {
        const price = priceOf(new Decimal('0.0000005'))

        expect(price?.value.toString()).toBe('0.000001')
    })

    it('converts one whole unit through the list converter', () => {
        const convertFiat = vi.fn(toEur)

        const price = priceOf(new Decimal('1.5'), null, convertFiat)

        expect(convertFiat).toHaveBeenCalledWith(
            REF,
            new Decimal('1.5'),
            new Decimal(1),
        )
        expect(price?.value.toString()).toBe('3')
        expect(price?.displayCurrency).toBe('EUR')
    })

    it('rounds the move to 2 dp, so a move that shows as 0.00% is flat', () => {
        expect(
            priceOf(
                new Decimal(1),
                new Decimal('-0.004'),
            )?.change24hPercent?.isZero(),
        ).toBe(true)
        expect(
            priceOf(
                new Decimal(1),
                new Decimal('3.185'),
            )?.change24hPercent?.toString(),
        ).toBe('3.19')
    })

    it('keeps a missing move missing, with the price intact', () => {
        const price = priceOf(new Decimal(1), null)

        expect(price?.change24hPercent).toBeNull()
        expect(price?.value.toString()).toBe('2')
    })

    it("names the native coin's glyph when the display currency is ALGO", () => {
        const convertFiat: AssetFiatConverter = () => ({
            displayCurrency: 'ALGO',
            value: new Decimal(5),
        })

        const price = priceOf(new Decimal(1), null, convertFiat)

        expect(price?.currencyAssetId).toBe('0')
        expect(price?.currencyChainId).toBe('algorand')
    })

    it('has no asset identity for a fiat display currency', () => {
        const price = priceOf(new Decimal(1))

        expect(price?.currencyAssetId).toBeNull()
        expect(price?.currencyChainId).toBe('algorand')
    })

    it('carries no chain for a plain USD amount that is no asset', () => {
        const price = toAssetUnitPrice({
            convertFiat: toEur,
            ref: null,
            usdPrice: new Decimal(1),
            usdChange24hPercent: null,
        })

        expect(price?.currencyAssetId).toBeNull()
        expect(price?.currencyChainId).toBeNull()
    })
})
