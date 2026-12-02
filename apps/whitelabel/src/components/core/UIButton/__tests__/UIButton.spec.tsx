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

import { fireEvent, render, screen } from '@test-utils/render'
import { UIButton } from '../UIButton'

describe('UIButton', () => {
    it('calls onPress when pressed', () => {
        const onPress = vi.fn()
        render(
            <UIButton
                title='Send'
                onPress={onPress}
            />,
        )

        fireEvent.click(screen.getByText('Send'))

        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('ignores presses while loading and shows the indicator instead of the title', () => {
        const onPress = vi.fn()
        render(
            <UIButton
                title='Send'
                onPress={onPress}
                isLoading
                testID='btn'
            />,
        )

        fireEvent.click(screen.getByTestId('btn'))

        expect(onPress).not.toHaveBeenCalled()
        expect(screen.queryByText('Send')).toBeNull()
        expect(screen.getByTestId('activity-indicator')).toBeTruthy()
        expect(screen.getByTestId('btn').getAttribute('aria-label')).toBe(
            'Send',
        )
    })

    it('ignores presses while disabled', () => {
        const onPress = vi.fn()
        render(
            <UIButton
                title='Send'
                onPress={onPress}
                isDisabled
                testID='btn'
            />,
        )

        fireEvent.click(screen.getByTestId('btn'))

        expect(onPress).not.toHaveBeenCalled()
    })
})
