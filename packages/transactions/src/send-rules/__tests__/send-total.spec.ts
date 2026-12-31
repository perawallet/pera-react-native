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

import { Decimal } from 'decimal.js'
import { describe, expect, it } from 'vitest'
import {
    DEFAULT_ASSET_VALUES,
    PeraAssetType,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import { sendTotalOf, type SendTotalInput } from '../send-total'

const NATIVE: PeraAsset = {
    ...DEFAULT_ASSET_VALUES,
    assetId: 'native',
    decimals: 18,
}
const TOKEN: PeraAsset = {
    ...DEFAULT_ASSET_VALUES,
    assetId: 'token',
    decimals: 6,
}
const COLLECTIBLE: PeraAsset = {
    ...TOKEN,
    peraMetadata: {
        ...DEFAULT_ASSET_VALUES.peraMetadata!,
        type: PeraAssetType.collectible,
    },
}
const FEE = new Decimal('0.000008523412')

const tokenTotal = (overrides: Partial<SendTotalInput> = {}) =>
    sendTotalOf({
        asset: TOKEN,
        nativeAsset: NATIVE,
        isNativeAsset: false,
        amount: new Decimal(25),
        fee: FEE,
        amountValue: new Decimal(25),
        feeValue: new Decimal('0.017046824'),
        ...overrides,
    })

describe('sendTotalOf', () => {
    it('adds the fee to a native amount in one line', () => {
        const { lines } = tokenTotal({
            asset: NATIVE,
            isNativeAsset: true,
            amount: new Decimal('0.5'),
        })

        expect(lines).toEqual([
            { asset: NATIVE, amount: new Decimal('0.500008523412') },
        ])
    })

    it('keeps a sub-micro fee exact', () => {
        const { lines } = tokenTotal({
            asset: NATIVE,
            isNativeAsset: true,
            amount: new Decimal('0.0125'),
            fee: new Decimal('0.000000216'),
        })

        expect(lines[0].amount.toFixed()).toBe('0.012500216')
    })

    it('lists a token and its native fee apart', () => {
        const { lines } = tokenTotal()

        expect(lines).toEqual([
            { asset: TOKEN, amount: new Decimal(25) },
            { asset: NATIVE, amount: FEE },
        ])
    })

    it('sums the amount and the fee in the preferred currency', () => {
        expect(tokenTotal().preferredValue?.toFixed()).toBe('25.017046824')
    })

    it.each([
        ['the amount has no price', { amountValue: null }],
        ['the fee has no price', { feeValue: null }],
        ['the asset is a collectible', { asset: COLLECTIBLE }],
    ])('has no preferred total when %s', (_, overrides) => {
        const total = tokenTotal(overrides)

        expect(total.preferredValue).toBeUndefined()
        expect(total.lines).toHaveLength(2)
    })
})
