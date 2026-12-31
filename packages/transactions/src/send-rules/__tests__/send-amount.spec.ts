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
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import type { ChainNotice, SpendableBalance } from '../../transfer-adapter'
import {
    checkSendAmount,
    offeredMaxAmount,
    reservedSendFee,
    type SendAmountInput,
} from '../send-amount'

const NATIVE: PeraAsset = {
    ...DEFAULT_ASSET_VALUES,
    assetId: '0',
    decimals: 6,
}
const TOKEN: PeraAsset = {
    ...DEFAULT_ASSET_VALUES,
    assetId: '123',
    decimals: 2,
}

const NOTICE: ChainNotice = {
    title: { key: i18nKey('send_funds.input.min_balance_title') },
    body: [],
}
const CLOSE_NOTICE: ChainNotice = {
    title: { key: i18nKey('send_funds.close_account.title') },
    body: [],
}

// Base units, as a chain's adapter returns them.
const spendableOf = ({
    balance,
    max,
    emptyAmount,
    reserve,
}: {
    balance: number | string
    max: number | string
    emptyAmount?: number
    reserve?: 'releasable' | 'firm'
}): SpendableBalance => ({
    balance: new Decimal(balance),
    max: new Decimal(max),
    reserved: new Decimal(balance).minus(max),
    ...(reserve
        ? { reserveNotice: { ...NOTICE, isFirm: reserve === 'firm' } }
        : {}),
    ...(emptyAmount === undefined
        ? {}
        : {
              emptyAccount: {
                  amount: new Decimal(emptyAmount),
                  notice: CLOSE_NOTICE,
              },
          }),
})

// 10 of the native asset held, 9 of them spendable while the account stays open.
const BALANCE_AND_MAX = { balance: 10_000_000, max: 9_000_000 }

const check = (
    amount: string | null,
    overrides: Partial<Omit<SendAmountInput, 'amount'>> = {},
) =>
    checkSendAmount({
        amount: amount === null ? null : new Decimal(amount),
        isNativeAsset: true,
        asset: NATIVE,
        nativeAsset: NATIVE,
        spendable: spendableOf(BALANCE_AND_MAX),
        ...overrides,
    })

const tokenCheck = (amount: string) =>
    check(amount, { isNativeAsset: false, asset: TOKEN })

describe('checkSendAmount', () => {
    it('takes an amount the balance can spend', () => {
        expect(check('5')).toEqual({ kind: 'valid', amount: new Decimal(5) })
    })

    it.each([
        ['nothing is typed', check(null)],
        ['it is negative', check('-1')],
        ['a token send is zero', tokenCheck('0')],
    ])('refuses the amount when %s', (_, result) => {
        expect(result).toEqual({ kind: 'invalid' })
    })

    it('takes a zero native payment, which is valid on-chain', () => {
        expect(check('0')).toEqual({ kind: 'valid', amount: new Decimal(0) })
    })

    it('takes an amount equal to the spendable max', () => {
        expect(check('9').kind).toBe('valid')
    })

    it('takes the whole balance when nothing is held back', () => {
        const spendable = spendableOf({ balance: 50, max: 50 })

        const result = check('0.5', {
            isNativeAsset: false,
            asset: TOKEN,
            spendable,
        })

        expect(result.kind).toBe('valid')
    })

    it('refuses an amount above the balance, even where the account can close', () => {
        const spendable = spendableOf({
            ...BALANCE_AND_MAX,
            emptyAmount: 9_999_000,
            reserve: 'releasable',
        })

        expect(check('10.000001', { spendable })).toEqual({
            kind: 'exceeds-balance',
        })
    })

    it('offers to close the account for an amount above max, up to the balance', () => {
        const spendable = spendableOf({
            ...BALANCE_AND_MAX,
            emptyAmount: 9_999_000,
        })

        const result = checkSendAmount({
            amount: new Decimal(10),
            isNativeAsset: false,
            asset: { ...TOKEN, decimals: 6 },
            nativeAsset: { ...NATIVE, decimals: 3 },
            spendable,
        })

        // The close amount is in the native asset's units, not the sent one's.
        expect(result).toEqual({
            kind: 'close-account',
            notice: CLOSE_NOTICE,
            closeAmount: new Decimal('9999'),
            keepOpenAmount: new Decimal(9),
        })
    })

    it('prefers closing the account over the reserve notice', () => {
        const spendable = spendableOf({
            ...BALANCE_AND_MAX,
            emptyAmount: 9_999_000,
            reserve: 'releasable',
        })

        expect(check('9.5', { spendable }).kind).toBe('close-account')
    })

    it.each(['releasable', 'firm'] as const)(
        'explains a %s reserve for an amount above max',
        reserve => {
            const spendable = spendableOf({ ...BALANCE_AND_MAX, reserve })

            expect(check('9.5', { spendable })).toEqual({
                kind: 'above-reserve',
                notice: { ...NOTICE, isFirm: reserve === 'firm' },
                maxAmount: new Decimal(9),
            })
        },
    )

    it('reads an amount above max as exceeding the balance on a chain that holds nothing back', () => {
        expect(check('9.5')).toEqual({ kind: 'exceeds-balance' })
    })

    // A prefill can carry more decimals than the asset has.
    it('catches an amount just above max without truncating it first', () => {
        expect(check('9.0000001').kind).toBe('exceeds-balance')
    })

    it('refuses anything above a zero balance', () => {
        const spendable = spendableOf({ balance: 0, max: 0 })

        expect(check('0.000001', { spendable }).kind).toBe('exceeds-balance')
        expect(check('0', { spendable }).kind).toBe('valid')
    })

    it.each([
        ['4', 'exceeds-balance'],
        ['2', 'valid'],
    ])(
        'checks %s of a 0-decimal asset with a balance of 3 as %s',
        (amount, kind) => {
            const result = check(amount, {
                isNativeAsset: false,
                asset: { ...TOKEN, decimals: 0 },
                spendable: spendableOf({ balance: 3, max: 3 }),
            })

            expect(result.kind).toBe(kind)
        },
    )

    it.each([
        ['1', 'valid'],
        ['1.000000000000000001', 'exceeds-balance'],
    ])('checks %s of an 18-decimal asset as %s', (amount, kind) => {
        const result = check(amount, {
            asset: { ...NATIVE, decimals: 18 },
            spendable: spendableOf({
                balance: '1000000000000000000',
                max: '1000000000000000000',
            }),
        })

        expect(result.kind).toBe(kind)
    })
})

describe('offeredMaxAmount', () => {
    it.each([
        ['the account can close', { emptyAmount: 9_999_000 }, '10'],
        ['the reserve can be released', { reserve: 'releasable' }, '10'],
        ['the reserve is firm', { reserve: 'firm' }, '9'],
        ['the chain holds nothing back', {}, '9'],
    ] as const)('when %s', (_, offer, expected) => {
        const amount = offeredMaxAmount({
            asset: NATIVE,
            spendable: spendableOf({ ...BALANCE_AND_MAX, ...offer }),
        })

        expect(amount.toFixed()).toBe(expected)
    })
})

describe('reservedSendFee', () => {
    it('reserves the max fee out of a native amount', () => {
        const fee = reservedSendFee({
            isNativeAsset: true,
            maxFeeAmount: new Decimal(1000),
        })

        expect(fee?.toFixed()).toBe('1000')
    })

    it.each([new Decimal(1000), undefined])(
        'reserves nothing out of a token amount (fee: %s)',
        maxFeeAmount => {
            const fee = reservedSendFee({ isNativeAsset: false, maxFeeAmount })

            expect(fee?.toFixed()).toBe('0')
        },
    )

    it('is unknown for a native amount until the fee is', () => {
        expect(
            reservedSendFee({ isNativeAsset: true, maxFeeAmount: undefined }),
        ).toBeUndefined()
    })
})
