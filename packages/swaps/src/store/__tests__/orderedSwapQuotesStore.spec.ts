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

import { beforeEach, describe, expect, test } from 'vitest'
import {
    isSwapQuoteOrdered,
    markSwapQuoteOrdered,
    useOrderedSwapQuotesStore,
} from '../orderedSwapQuotesStore'

describe('orderedSwapQuotesStore', () => {
    beforeEach(() => {
        useOrderedSwapQuotesStore.getState().resetState()
    })

    test('a marked quote reads as ordered', () => {
        markSwapQuoteOrdered('quote-1')

        expect(isSwapQuoteOrdered('quote-1')).toBe(true)
    })

    test('an unknown quote is not ordered', () => {
        markSwapQuoteOrdered('quote-1')

        expect(isSwapQuoteOrdered('quote-2')).toBe(false)
    })

    test('marking twice keeps one entry', () => {
        markSwapQuoteOrdered('quote-1')
        markSwapQuoteOrdered('quote-1')

        expect(useOrderedSwapQuotesStore.getState().orderedQuoteIds).toEqual([
            'quote-1',
        ])
    })

    test('the 51st mark evicts the oldest', () => {
        for (let i = 1; i <= 51; i += 1) markSwapQuoteOrdered(`quote-${i}`)

        expect(isSwapQuoteOrdered('quote-1')).toBe(false)
        expect(isSwapQuoteOrdered('quote-2')).toBe(true)
        expect(isSwapQuoteOrdered('quote-51')).toBe(true)
    })

    test('resetState clears every mark', () => {
        markSwapQuoteOrdered('quote-1')

        useOrderedSwapQuotesStore.getState().resetState()

        expect(isSwapQuoteOrdered('quote-1')).toBe(false)
    })
})
