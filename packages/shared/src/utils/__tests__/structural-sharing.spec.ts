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
import { Decimal } from '../decimal-config'
import { shareEqualDecimals } from '../structural-sharing'

const row = (assetId: string, amount: number) => ({
    assetId,
    amount: new Decimal(amount),
    usdPrice: null,
    scope: { chainId: 'algorand' },
})

describe('utils/structural-sharing', () => {
    test('returns the previous rows when an equal read comes in', () => {
        const previous = [row('0', 5), row('1', 7)]

        expect(shareEqualDecimals(previous, [row('0', 5), row('1', 7)])).toBe(
            previous,
        )
    })

    test('renews only the row whose Decimal changed', () => {
        const previous = [row('0', 5), row('1', 7)]
        const next = [row('0', 5), row('1', 8)]

        const shared = shareEqualDecimals(previous, next) as typeof next

        expect(shared).toEqual(next)
        expect(shared[0]).toBe(previous[0])
        expect(shared[1]).not.toBe(previous[1])
    })

    test.each([
        ['a row was added', [row('0', 5)], [row('0', 5), row('1', 7)]],
        ['a row was removed', [row('0', 5), row('1', 7)], [row('0', 5)]],
        ['a field appeared', { a: 1 }, { a: 1, b: undefined }],
        ['a Decimal became null', { a: new Decimal(1) }, { a: null }],
        ['a null became a Decimal', { a: null }, { a: new Decimal(1) }],
        ['there was nothing before', undefined, [row('0', 5)]],
    ])('returns the new data when %s', (_case, previous, next) => {
        const shared = shareEqualDecimals(previous, next)

        expect(shared).not.toBe(previous)
        expect(shared).toStrictEqual(next)
    })
})
