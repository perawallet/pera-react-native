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
import { UIListRow } from '../UIListRow'

describe('UIListRow', () => {
    it('calls onPress when pressed', () => {
        const onPress = vi.fn()
        render(
            <UIListRow
                title='Account'
                onPress={onPress}
            />,
        )

        fireEvent.click(screen.getByRole('button'))

        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('is not a button without onPress', () => {
        render(
            <UIListRow
                title='Account'
                subtitle='Main'
            />,
        )

        expect(screen.getByText('Main')).toBeTruthy()
        expect(screen.queryByRole('button')).toBeNull()
    })
})
