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

import { TouchableOpacity } from 'react-native'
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

    it('marks a selected row as selected and shows the check', () => {
        render(
            <UIListRow
                title='EUR'
                isSelected
                onPress={vi.fn()}
            />,
        )

        const props = vi.mocked(TouchableOpacity).mock.lastCall![0] as {
            accessibilityState: { selected: boolean }
        }
        expect(props.accessibilityState).toEqual({ selected: true })
        expect(screen.getByTestId('ui-icon-check')).toBeTruthy()
    })

    it('marks an unselected row as not selected, without a check', () => {
        render(
            <UIListRow
                title='USD'
                isSelected={false}
                onPress={vi.fn()}
            />,
        )

        const props = vi.mocked(TouchableOpacity).mock.lastCall![0] as {
            accessibilityState: { selected: boolean }
        }
        expect(props.accessibilityState).toEqual({ selected: false })
        expect(screen.queryByTestId('ui-icon-check')).toBeNull()
    })

    it('announces an on/off row as a checkbox with its state', () => {
        const { rerender } = render(
            <UIListRow
                title='I understand'
                isChecked={false}
                onPress={vi.fn()}
            />,
        )
        const lastProps = () =>
            vi.mocked(TouchableOpacity).mock.lastCall![0] as {
                accessibilityRole: string
                accessibilityState: { checked: boolean }
            }

        expect(lastProps().accessibilityRole).toBe('checkbox')
        expect(lastProps().accessibilityState).toMatchObject({ checked: false })

        rerender(
            <UIListRow
                title='I understand'
                isChecked
                onPress={vi.fn()}
            />,
        )

        expect(lastProps().accessibilityState).toMatchObject({ checked: true })
    })
})
