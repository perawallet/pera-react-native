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

import { render, screen } from '@test-utils/render'
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { useWindowDimensions } from 'react-native'
import { PWText } from '../PWText'

const BOXED_TEXT = { fontSize: 20, lineHeight: 28 }

describe('PWText', () => {
    describe('minimumFontScale default', () => {
        it('defaults minimumFontScale to 0.5 when adjustsFontSizeToFit is true', () => {
            render(<PWText adjustsFontSizeToFit>Shrinkable</PWText>)
            const element = screen.getByText('Shrinkable')
            expect(element.getAttribute('minimumfontscale')).toBe('0.5')
        })

        it('allows overriding minimumFontScale when adjustsFontSizeToFit is true', () => {
            render(
                <PWText
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                >
                    Shrinkable
                </PWText>,
            )
            const element = screen.getByText('Shrinkable')
            expect(element.getAttribute('minimumfontscale')).toBe('0.7')
        })

        it('does not set minimumFontScale when adjustsFontSizeToFit is not set', () => {
            render(<PWText>Normal</PWText>)
            const element = screen.getByText('Normal')
            expect(element.getAttribute('minimumfontscale')).toBeNull()
        })
    })

    describe('hyphenation on Android', () => {
        const hyphenationOf = (testID: string) =>
            screen
                .getByTestId(testID)
                .getAttribute('android_hyphenationfrequency')

        it('is on for text carrying a soft hyphen, also among several children', () => {
            render(
                <>
                    <PWText testID='plain'>{'Gemeinschafts\u00ADkonto'}</PWText>
                    <PWText testID='mixed'>
                        {'Gemeinschafts\u00ADkonto'} {2}
                    </PWText>
                </>,
            )

            expect(hyphenationOf('plain')).toBe('normal')
            expect(hyphenationOf('mixed')).toBe('normal')
        })

        it('stays off for any other text, so a name or note never gains a hyphen', () => {
            render(<PWText testID='text'>Gemeinschaftskonto</PWText>)

            expect(hyphenationOf('text')).toBeNull()
        })

        it('stays off on a single line, which cannot break', () => {
            render(
                <PWText
                    truncate
                    testID='text'
                >
                    {'Gemeinschafts\u00ADkonto'}
                </PWText>,
            )

            expect(hyphenationOf('text')).toBeNull()
        })
    })

    describe('truncate', () => {
        it('defaults numberOfLines to 1 and ellipsizeMode to tail', () => {
            render(<PWText truncate>Long text</PWText>)
            const element = screen.getByText('Long text')
            expect(element.getAttribute('numberoflines')).toBe('1')
            expect(element.getAttribute('ellipsizemode')).toBe('tail')
        })

        it('lets explicit numberOfLines and ellipsizeMode override the defaults', () => {
            render(
                <PWText
                    truncate
                    numberOfLines={2}
                    ellipsizeMode='middle'
                >
                    Long text
                </PWText>,
            )
            const element = screen.getByText('Long text')
            expect(element.getAttribute('numberoflines')).toBe('2')
            expect(element.getAttribute('ellipsizemode')).toBe('middle')
        })

        it('does not set truncation attributes when truncate is absent', () => {
            render(<PWText>Plain</PWText>)
            const element = screen.getByText('Plain')
            expect(element.getAttribute('numberoflines')).toBeNull()
        })
    })

    describe('allowFontScaling', () => {
        beforeEach(() => {
            vi.mocked(useWindowDimensions).mockReturnValue({
                width: 375,
                height: 812,
                scale: 2,
                fontScale: 2,
            })
        })

        afterEach(() => {
            vi.mocked(useWindowDimensions).mockReturnValue({
                width: 375,
                height: 812,
            } as ReturnType<typeof useWindowDimensions>)
        })

        it('keeps the style line height when font scaling is off', () => {
            render(
                <PWText
                    allowFontScaling={false}
                    style={BOXED_TEXT}
                >
                    Fixed
                </PWText>,
            )

            const { lineHeight } = screen.getByText('Fixed').style
            expect(Number(lineHeight)).toBe(28)
        })

        it('still scales the line height by default', () => {
            render(<PWText style={BOXED_TEXT}>Scaled</PWText>)

            const { lineHeight } = screen.getByText('Scaled').style
            expect(Number(lineHeight)).toBeCloseTo(38 / 1.5)
        })
    })
})
