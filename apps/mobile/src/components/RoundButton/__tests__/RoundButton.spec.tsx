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

import { describe, it, expect, vi } from 'vitest'
import React from 'react'
import { render, fireEvent, screen } from '@test-utils/render'
import { RoundButton } from '../RoundButton'

describe('RoundButton', () => {
    it('renders title if provided', () => {
        render(
            <RoundButton
                icon='plus'
                title='Add'
            />,
        )
        expect(screen.getByText('Add')).toBeTruthy()
    })

    it('is a button named by its title', () => {
        const onPress = vi.fn()
        render(
            <RoundButton
                icon='plus'
                title='Add'
                onPress={onPress}
            />,
        )

        fireEvent.click(screen.getByRole('button', { name: 'Add' }))
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('calls onPress when clicked', () => {
        const onPress = vi.fn()
        render(
            <RoundButton
                accessibilityLabel='Add'
                icon='plus'
                onPress={onPress}
            />,
        )

        // Find the icon (which is rendered as a TouchableOpacity in our mock)
        fireEvent.click(screen.getByTestId('icon-plus'))
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('lets the title wrap to the given number of lines', () => {
        render(
            <RoundButton
                icon='edit-pen'
                title='Rename Account'
                titleNumberOfLines={2}
            />,
        )

        expect(
            screen.getByText('Rename Account').getAttribute('numberoflines'),
        ).toBe('2')
    })

    it('calls onPress for the destructive variant', () => {
        const onPress = vi.fn()
        render(
            <RoundButton
                accessibilityLabel='Add'
                icon='unlink'
                variant='destructive'
                onPress={onPress}
                testID='remove-button'
            />,
        )

        fireEvent.click(screen.getByTestId('remove-button'))
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it('does not call onPress when disabled', () => {
        const onPress = vi.fn()
        render(
            <RoundButton
                accessibilityLabel='Add'
                icon='plus'
                onPress={onPress}
                disabled
                testID='round-button'
            />,
        )

        fireEvent.click(screen.getByTestId('round-button'))
        expect(onPress).not.toHaveBeenCalled()
    })

    it('renders the corner badge only when badgeIcon is set', () => {
        const { rerender } = render(
            <RoundButton
                icon='plus'
                title='Send'
            />,
        )
        expect(screen.queryByTestId('icon-snowflake')).toBeNull()

        rerender(
            <RoundButton
                icon='plus'
                title='Send'
                badgeIcon='snowflake'
            />,
        )
        expect(screen.getByTestId('icon-snowflake')).toBeTruthy()
    })
})
