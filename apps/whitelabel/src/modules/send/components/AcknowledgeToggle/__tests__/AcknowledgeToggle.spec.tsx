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
import { AcknowledgeToggle } from '../AcknowledgeToggle'

const lastRowProps = () =>
    vi.mocked(TouchableOpacity).mock.lastCall![0] as {
        accessibilityRole: string
        accessibilityState: { checked: boolean }
    }

// The tick's colour is the only visual cue, so screen readers need the state.
describe('AcknowledgeToggle', () => {
    it('exposes its acknowledged state to screen readers', () => {
        const onToggle = vi.fn()
        const { rerender } = render(
            <AcknowledgeToggle
                label='I checked the address'
                isChecked={false}
                onToggle={onToggle}
            />,
        )

        expect(lastRowProps().accessibilityRole).toBe('checkbox')
        expect(lastRowProps().accessibilityState).toMatchObject({
            checked: false,
        })

        fireEvent.click(screen.getByText('I checked the address'))
        expect(onToggle).toHaveBeenCalledTimes(1)

        rerender(
            <AcknowledgeToggle
                label='I checked the address'
                isChecked
                onToggle={onToggle}
            />,
        )

        expect(lastRowProps().accessibilityState).toMatchObject({
            checked: true,
        })
    })
})
