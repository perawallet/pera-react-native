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
import { parseAmountInput } from '../parseAmountInput'

describe('parseAmountInput', () => {
    it('rejects more fraction digits than the asset allows', () => {
        expect(parseAmountInput('1.234', 2)).toBeNull()
    })

    it('accepts a value within the allowed decimals', () => {
        const result = parseAmountInput('1.23', 2)

        expect(result?.value?.equals(new Decimal('1.23'))).toBe(true)
    })

    it('returns an empty value for empty text', () => {
        expect(parseAmountInput('', 6)).toEqual({ text: '', value: undefined })
    })

    it('prefixes a leading point with zero', () => {
        const result = parseAmountInput('.5', 6)

        expect(result?.text).toBe('0.5')
        expect(result?.value?.equals(new Decimal('0.5'))).toBe(true)
    })

    it('rejects a second decimal point', () => {
        expect(parseAmountInput('1.2.3', 6)).toBeNull()
    })

    it('strips leading zeros', () => {
        expect(parseAmountInput('00012', 6)?.text).toBe('12')
    })

    it('keeps a trailing point while typing', () => {
        const result = parseAmountInput('1.', 6)

        expect(result?.text).toBe('1.')
        expect(result?.value?.equals(new Decimal('1'))).toBe(true)
    })

    it('accepts whole numbers only when decimals is 0', () => {
        expect(parseAmountInput('1', 0)).not.toBeNull()
        expect(parseAmountInput('1.', 0)).toBeNull()
    })

    it('treats a comma as the decimal separator', () => {
        const result = parseAmountInput('1,5', 6)

        expect(result?.text).toBe('1.5')
        expect(result?.value?.equals(new Decimal('1.5'))).toBe(true)
        expect(parseAmountInput('1,2,3', 6)).toBeNull()
    })

    it('rejects negative amounts', () => {
        expect(parseAmountInput('-1', 6)).toBeNull()
    })
})
