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
import { RemoteConfigDefaults } from '@perawallet/wallet-extension-platform'
import { readSwapPriceImpactThresholds } from '../swapPriceImpactThresholds'

const LOW_KEY = 'swap_price_impact_low_threshold'
const HIGH_KEY = 'swap_price_impact_high_threshold'
const USD_LOSS_KEY = 'swap_usd_loss_threshold'

// As the platform service answers: its own fallback is 0, not the caller's.
const configOf = (values: Record<string, unknown>) => ({
    getNumberValue: (key: string) => (values[key] ?? 0) as number,
})

describe('readSwapPriceImpactThresholds', () => {
    it('falls back to the defaults the platform registers', () => {
        expect(readSwapPriceImpactThresholds(configOf({}))).toEqual({
            low: RemoteConfigDefaults.swap_price_impact_low_threshold,
            high: RemoteConfigDefaults.swap_price_impact_high_threshold,
            usdLoss: RemoteConfigDefaults.swap_usd_loss_threshold,
        })
    })

    it.each([
        ['usable remote values', 2, 4, { low: 2, high: 4 }],
        ['no remote value', undefined, undefined, { low: 1, high: 5 }],
        ['zero', 0, 0, { low: 1, high: 5 }],
        ['a negative value', -3, -1, { low: 1, high: 5 }],
        ['a malformed value', Number.NaN, Infinity, { low: 1, high: 5 }],
        ['a high limit above the cap', 2, 50, { low: 2, high: 5 }],
        ['a low limit above the high one', 4, 3, { low: 3, high: 3 }],
        ['a low limit above the capped high one', 20, 50, { low: 5, high: 5 }],
    ])('reads %s', (_label, low, high, expected) => {
        const config = configOf({ [LOW_KEY]: low, [HIGH_KEY]: high })

        expect(readSwapPriceImpactThresholds(config)).toEqual({
            ...expected,
            usdLoss: 5,
        })
    })

    it.each([
        ['a lower one', 3, 3],
        ['a higher one', 8, 8],
        ['one at the cap', 10, 10],
        ['one above the cap', 1000, 10],
        ['zero', 0, 5],
        ['a negative value', -2, 5],
        ['a malformed value', Number.NaN, 5],
        ['an infinite value', Infinity, 5],
    ])(
        'reads %s as the USD loss limit and leaves price impact alone',
        (_label, remote, usdLoss) => {
            const config = configOf({ [USD_LOSS_KEY]: remote })

            expect(readSwapPriceImpactThresholds(config)).toEqual({
                low: 1,
                high: 5,
                usdLoss,
            })
        },
    )
})
