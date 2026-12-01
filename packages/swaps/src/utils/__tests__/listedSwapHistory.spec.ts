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
import { isListedSwap } from '../listedSwapHistory'
import { makeSwapHistoryItem } from '../../__tests__/swapHistoryFixture'

describe('swaps/isListedSwap', () => {
    test.each([
        'pending',
        'in_progress',
        'completed',
        'failed',
        'refunded',
    ] as const)('lists a %s swap', status => {
        expect(isListedSwap(makeSwapHistoryItem({ status }))).toBe(true)
    })

    test.each(['expired', 'cancelled'] as const)(
        'leaves out a %s order',
        status => {
            expect(isListedSwap(makeSwapHistoryItem({ status }))).toBe(false)
        },
    )

    test('leaves out a swap naming an asset the wallet cannot resolve', () => {
        expect(isListedSwap(makeSwapHistoryItem({ assetOut: null }))).toBe(
            false,
        )
    })
})
