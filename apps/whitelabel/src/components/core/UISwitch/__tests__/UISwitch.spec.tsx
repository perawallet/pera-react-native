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

import { Switch } from 'react-native'
import { fireEvent, render, screen } from '@test-utils/render'
import { UISwitch } from '../UISwitch'

const lastSwitchProps = () =>
    vi.mocked(Switch).mock.lastCall![0] as {
        accessibilityRole: string
        accessibilityLabel: string
        accessibilityState: { checked: boolean; disabled: boolean }
    }

describe('UISwitch', () => {
    it('announces itself as a labelled switch with its checked state', () => {
        render(
            <UISwitch
                isChecked
                onToggle={vi.fn()}
                accessibilityLabel='Face ID'
            />,
        )

        expect(lastSwitchProps()).toMatchObject({
            accessibilityRole: 'switch',
            accessibilityLabel: 'Face ID',
            accessibilityState: { checked: true, disabled: false },
        })
    })

    it('announces an unchecked, disabled switch', () => {
        render(
            <UISwitch
                isChecked={false}
                isDisabled
                onToggle={vi.fn()}
                accessibilityLabel='Face ID'
            />,
        )

        expect(lastSwitchProps().accessibilityState).toEqual({
            checked: false,
            disabled: true,
        })
    })

    it('asks to toggle when pressed', () => {
        const onToggle = vi.fn()
        render(
            <UISwitch
                isChecked
                onToggle={onToggle}
                accessibilityLabel='Face ID'
                testID='switch'
            />,
        )

        fireEvent.click(screen.getByTestId('switch'))

        expect(onToggle).toHaveBeenCalledTimes(1)
    })
})
