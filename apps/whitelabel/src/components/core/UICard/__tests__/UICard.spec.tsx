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
import { UICard } from '../UICard'

describe('UICard', () => {
    it('is a named button that calls onPress', () => {
        const onPress = vi.fn()
        render(
            <UICard
                onPress={onPress}
                accessibilityLabel='Algo'
            >
                <UIText>1.5 ALGO</UIText>
            </UICard>,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Algo' }))

        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('is not a button without onPress', () => {
        render(
            <UICard>
                <UIText>Total</UIText>
            </UICard>,
        )

        expect(screen.getByText('Total')).toBeTruthy()
        expect(screen.queryByRole('button')).toBeNull()
    })
})
