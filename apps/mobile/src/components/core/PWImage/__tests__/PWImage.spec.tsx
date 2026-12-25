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

import React, { useLayoutEffect } from 'react'
import { View } from 'react-native'
import { render, screen, fireEvent } from '@test-utils/render'
import { describe, it, expect } from 'vitest'
import { PWImage } from '../PWImage'

// The expo-image test double never fires onLoad on its own, so PWImage stays
// in its loading state — the placeholder overlay renders unless it is
// suppressed. Load completion is driven manually via fireEvent.load.
describe('PWImage', () => {
    const hasTint = () =>
        screen.getByTestId('wrapper').style.backgroundColor !== ''

    it('shows the loading overlay again when the source uri changes', () => {
        const { rerender } = render(
            <PWImage
                source={{ uri: 'https://example.test/a.png' }}
                PlaceholderContent={<View testID='placeholder' />}
            />,
        )
        fireEvent.load(screen.getByTestId('expo-image'))
        expect(screen.queryByTestId('placeholder')).toBeNull()

        rerender(
            <PWImage
                source={{ uri: 'https://example.test/b.png' }}
                PlaceholderContent={<View testID='placeholder' />}
            />,
        )

        expect(screen.queryByTestId('placeholder')).toBeTruthy()
    })

    it('shows the loading placeholder while loading by default', () => {
        render(
            <PWImage
                source={{ uri: 'https://example.test/a.png' }}
                PlaceholderContent={<View testID='placeholder' />}
            />,
        )

        expect(screen.queryByTestId('placeholder')).toBeTruthy()
    })

    it('does not mount the spinner animation unless the caller asks for it', () => {
        render(<PWImage source={{ uri: 'https://example.test/a.png' }} />)

        expect(screen.queryByTestId('activity-indicator')).toBeNull()
    })

    it.each(['load', 'error'] as const)(
        'leaves no tint behind the image after %s',
        event => {
            render(
                <PWImage
                    source={{ uri: 'https://example.test/a.png' }}
                    testID='wrapper'
                />,
            )
            expect(hasTint()).toBe(true)

            fireEvent[event](screen.getByTestId('expo-image'))

            expect(hasTint()).toBe(false)
        },
    )

    it('leaves no tint when each cached image loads before effects run', () => {
        const Cached = ({ uri }: { uri: string }) => {
            useLayoutEffect(() => {
                screen
                    .getByTestId('expo-image')
                    .dispatchEvent(new Event('load'))
            }, [uri])
            return (
                <PWImage
                    source={{ uri }}
                    testID='wrapper'
                />
            )
        }

        const { rerender } = render(<Cached uri='https://example.test/a.png' />)
        expect(hasTint()).toBe(false)

        rerender(<Cached uri='https://example.test/b.png' />)
        expect(hasTint()).toBe(false)
    })

    it('suppresses the loading overlay when showLoadingIndicator is false', () => {
        render(
            <PWImage
                source={{ uri: 'https://example.test/a.png' }}
                PlaceholderContent={<View testID='placeholder' />}
                showLoadingIndicator={false}
            />,
        )

        expect(screen.queryByTestId('placeholder')).toBeNull()
    })
})
