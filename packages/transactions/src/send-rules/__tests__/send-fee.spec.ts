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
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import {
    resizeMaxAmount,
    sendFeeChecksFor,
    sendFeeCoverageOf,
    type ResizeMaxInput,
    type SendFeeCoverageInput,
} from '../send-fee'

const NATIVE: PeraAsset = {
    ...DEFAULT_ASSET_VALUES,
    assetId: '0',
    decimals: 6,
}

// Base units of the native asset.
const NATIVE_MAX = new Decimal(1_000_000)
const MAX_FEE = new Decimal(1000)

const resize = (overrides: Partial<ResizeMaxInput> = {}) =>
    resizeMaxAmount({
        amount: new Decimal('0.9'),
        isMaxResized: true,
        asset: NATIVE,
        nativeMax: NATIVE_MAX,
        maxFeeAmount: MAX_FEE,
        ...overrides,
    })

const coverage = (overrides: Partial<SendFeeCoverageInput> = {}) =>
    sendFeeCoverageOf({
        isFeeCoverageChecked: true,
        isMaxResized: false,
        isNativeAsset: true,
        amountBaseUnits: NATIVE_MAX.minus(MAX_FEE),
        nativeMax: NATIVE_MAX,
        maxFeeAmount: MAX_FEE,
        ...overrides,
    })

const SHORTFALL = { kind: 'shortfall', maxFeeAmount: MAX_FEE }

describe('sendFeeChecksFor', () => {
    it.each`
        hasSendFlow | isNativeAsset | isMaxAmount | isFeeCoverageChecked | isMaxResized
        ${true}     | ${true}       | ${true}     | ${false}             | ${false}
        ${true}     | ${true}       | ${false}    | ${false}             | ${false}
        ${true}     | ${false}      | ${true}     | ${true}              | ${false}
        ${true}     | ${false}      | ${false}    | ${true}              | ${false}
        ${false}    | ${true}       | ${true}     | ${true}              | ${true}
        ${false}    | ${true}       | ${false}    | ${true}              | ${false}
        ${false}    | ${false}      | ${true}     | ${true}              | ${false}
        ${false}    | ${false}      | ${false}    | ${true}              | ${false}
    `(
        'send flow $hasSendFlow, native $isNativeAsset, MAX $isMaxAmount',
        ({ isFeeCoverageChecked, isMaxResized, ...input }) => {
            expect(sendFeeChecksFor(input)).toEqual({
                isFeeCoverageChecked,
                isMaxResized,
            })
        },
    )
})

describe('resizeMaxAmount', () => {
    it.each([
        ['slower', 500, '0.9995'],
        ['faster', 3000, '0.997'],
    ])('re-sizes MAX to a %s fee', (_, maxFee, expected) => {
        expect(resize({ maxFeeAmount: new Decimal(maxFee) })?.toFixed()).toBe(
            expected,
        )
    })

    it('never goes below zero', () => {
        const amount = resize({ nativeMax: new Decimal(10) })

        expect(amount?.toFixed()).toBe('0')
    })

    it.each([
        ['it is not a re-sized MAX', { isMaxResized: false }],
        ['the asset is missing', { asset: null }],
        ['the balance is missing', { nativeMax: undefined }],
        ['the fee is missing', { maxFeeAmount: undefined }],
    ])('leaves the amount alone when %s', (_, overrides) => {
        expect(resize(overrides)?.toFixed()).toBe('0.9')
    })

    it('has no amount to leave alone when none is set', () => {
        expect(
            resize({ amount: undefined, isMaxResized: false }),
        ).toBeUndefined()
    })
})

describe('sendFeeCoverageOf', () => {
    it('is covered when amount and fee fit the balance exactly', () => {
        expect(coverage()).toEqual({ kind: 'covered' })
    })

    it('falls short when the balance is one unit under', () => {
        expect(coverage({ nativeMax: NATIVE_MAX.minus(1) })).toEqual(SHORTFALL)
    })

    it.each([
        ['covered', MAX_FEE, { kind: 'covered' }],
        ['short', MAX_FEE.minus(1), SHORTFALL],
    ])('needs only the fee for a token send (%s)', (_, nativeMax, expected) => {
        const result = coverage({
            isNativeAsset: false,
            amountBaseUnits: new Decimal(5_000_000),
            nativeMax,
        })

        expect(result).toEqual(expected)
    })

    // The whole balance goes on the fee, which the sum of amount and fee misses.
    it('reports a MAX that re-sized to nothing', () => {
        const result = coverage({
            isMaxResized: true,
            amountBaseUnits: new Decimal(0),
            nativeMax: MAX_FEE,
        })

        expect(result).toEqual(SHORTFALL)
    })

    it('lets a typed zero payment through on a balance that only pays the fee', () => {
        const result = coverage({
            amountBaseUnits: new Decimal(0),
            nativeMax: MAX_FEE,
        })

        expect(result).toEqual({ kind: 'covered' })
    })

    it('is covered without a balance when coverage is not checked', () => {
        const result = coverage({
            isFeeCoverageChecked: false,
            nativeMax: undefined,
            amountBaseUnits: undefined,
        })

        expect(result).toEqual({ kind: 'covered' })
    })

    it.each([
        ['the fee is unknown', { maxFeeAmount: undefined }],
        [
            'the fee is unknown and coverage is not checked',
            { maxFeeAmount: undefined, isFeeCoverageChecked: false },
        ],
        ['the balance has not loaded', { nativeMax: undefined }],
        ['there is no amount', { amountBaseUnits: undefined }],
    ])('is pending while %s', (_, overrides) => {
        expect(coverage(overrides)).toEqual({ kind: 'pending' })
    })
})
