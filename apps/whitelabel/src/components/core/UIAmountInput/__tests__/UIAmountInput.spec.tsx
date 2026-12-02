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
import { fireEvent, render, screen } from '@test-utils/render'
import { UIAmountInput } from '../UIAmountInput'

describe('UIAmountInput', () => {
    it('drops a keystroke beyond the allowed decimals', () => {
        const onChange = vi.fn()
        render(
            <UIAmountInput
                value={undefined}
                onChange={onChange}
                decimals={2}
                symbol='ALGO'
                label='Amount'
                testID='amount'
            />,
        )
        const input = screen.getByTestId('amount') as HTMLInputElement

        fireEvent.change(input, { target: { value: '1.23' } })
        fireEvent.change(input, { target: { value: '1.239' } })

        expect(input.value).toBe('1.23')
        const last = onChange.mock.calls.at(-1)?.[0]
        expect(last.equals(new Decimal('1.23'))).toBe(true)
        expect(screen.getByText('ALGO')).toBeTruthy()
        expect(input.getAttribute('accessibilityLabel')).toBe('Amount')
    })
})
