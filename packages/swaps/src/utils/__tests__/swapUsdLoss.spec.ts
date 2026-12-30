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
import { swapUsdLossPercent } from '../swapUsdLoss'

const lossOf = (
    amountInUsdValue?: string | null,
    amountOutUsdValue?: string | null,
) =>
    swapUsdLossPercent({
        amountInUsdValue: amountInUsdValue as string | null,
        amountOutUsdValue: amountOutUsdValue as string | null,
    })?.toString() ?? null

const UNREADABLE = [
    null,
    undefined,
    '',
    ' 5 ',
    'abc',
    'NaN',
    'Infinity',
    '-1',
    '-0',
    '0x1A',
    '1_000',
    '1e3',
]

describe('swapUsdLossPercent', () => {
    it.each([
        ['100', '95', '5'],
        ['100', '98', '2'],
        ['100', '0', '100'],
        ['100', '101', '0'],
        ['12.5', '12.5', '0'],
    ])('reads paying %s for %s as a %s%% loss', (paid, received, loss) => {
        expect(lossOf(paid, received)).toBe(loss)
    })

    it.each(['0', '0.000000000000'])(
        'cannot work out a loss on a paid value of %s',
        paid => {
            expect(lossOf(paid, '1')).toBeNull()
        },
    )

    it.each(UNREADABLE)('cannot read a paid value of %j', value => {
        expect(lossOf(value, '1')).toBeNull()
    })

    it.each(UNREADABLE)('cannot read a received value of %j', value => {
        expect(lossOf('1', value)).toBeNull()
    })
})
