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
import { UIText } from '../../UIText'
import { UIScreen } from '../UIScreen'

describe('UIScreen', () => {
    it('calls onBack from the back button', () => {
        const onBack = vi.fn()
        render(
            <UIScreen
                title='Settings'
                onBack={onBack}
                backLabel='Back'
            >
                {null}
            </UIScreen>,
        )

        fireEvent.click(screen.getByLabelText('Back'))

        expect(onBack).toHaveBeenCalledTimes(1)
    })

    it('has no back button without onBack', () => {
        render(<UIScreen title='Settings'>{null}</UIScreen>)

        expect(screen.getByText('Settings')).toBeTruthy()
        expect(screen.queryByTestId('ui-screen-back')).toBeNull()
    })

    it('shows headerLeft in the back button slot when there is no back action', () => {
        render(<UIScreen headerLeft={<UIText>Logo</UIText>}>{null}</UIScreen>)

        expect(screen.getByText('Logo')).toBeTruthy()
    })

    it('shows the back button, not headerLeft, when onBack is set', () => {
        render(
            <UIScreen
                onBack={vi.fn()}
                backLabel='Back'
                headerLeft={<UIText>Logo</UIText>}
            >
                {null}
            </UIScreen>,
        )

        expect(screen.getByLabelText('Back')).toBeTruthy()
        expect(screen.queryByText('Logo')).toBeNull()
    })
})
