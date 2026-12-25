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

import { render, fireEvent } from '@test-utils/render'
import { describe, it, expect, vi } from 'vitest'
import { PWSwitch } from '../PWSwitch'

const mockHaptics = vi.hoisted(() => ({ selection: vi.fn() }))

vi.mock('@hooks/useHaptics', () => ({
    useHaptics: () => mockHaptics,
}))

describe('PWSwitch', () => {
    it('hands its name to the switch', () => {
        const { getByRole } = render(
            <PWSwitch
                accessibilityLabel='Haptics'
                value={false}
                onValueChange={vi.fn()}
            />,
        )

        expect(getByRole('switch').getAttribute('accessibilitylabel')).toBe(
            'Haptics',
        )
    })

    it('calls onValueChange when toggled', () => {
        const onValueChange = vi.fn()
        const { getByRole } = render(
            <PWSwitch
                accessibilityLabel='Haptics'
                value={false}
                onValueChange={onValueChange}
            />,
        )
        // Switch often has role 'switch'
        fireEvent.click(getByRole('switch'))
        expect(onValueChange).toHaveBeenCalledWith(true)
    })

    it('plays the selection haptic when toggled', () => {
        mockHaptics.selection.mockClear()
        const { getByRole } = render(
            <PWSwitch
                accessibilityLabel='Haptics'
                value={false}
                onValueChange={vi.fn()}
            />,
        )

        fireEvent.click(getByRole('switch'))

        expect(mockHaptics.selection).toHaveBeenCalledTimes(1)
    })
})
