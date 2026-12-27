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

import type { ComponentProps } from 'react'
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native'
import { ThemeProvider, type Theme } from '@rneui/themed'
import { fireEvent, render, screen } from '@test-utils/render'
import { describe, it, expect, vi, beforeAll } from 'vitest'
import { getTheme } from '@theme/theme'
import { getIconPixelSize } from '../types'

// The unit setup stubs PWIcon globally (test-utils/mocks/pw-icon.ts), so these
// tests load the real implementation via importActual and spy on the icon leaf
// to inspect the props it receives.
describe('PWIcon forwarded props', () => {
    const theme = getTheme('light') as Theme
    let RealPWIcon: (typeof import('../PWIcon'))['PWIcon']
    let getCapturedProps: () => Record<string, unknown>
    let getCapturedHitSlop: () => unknown
    let getCapturedStyle: () => StyleProp<ViewStyle> | undefined

    // Load the real component + its capturing icon leaf once — the icon
    // component reference is baked into ICON_LIBRARY on first import, so a
    // second doMock/importActual pair would be ignored by the already-cached
    // module. Both tests re-render through the one captured leaf instead.
    beforeAll(async () => {
        let capturedProps: Record<string, unknown> = {}
        let capturedHitSlop: unknown
        vi.doMock('@assets/icons/algo.svg', () => ({
            default: (props: Record<string, unknown>) => {
                capturedProps = props
                return null
            },
        }))
        vi.doMock('../../PWTouchableOpacity', async importOriginal => {
            const actual =
                await importOriginal<
                    typeof import('../../PWTouchableOpacity')
                >()
            return {
                ...actual,
                PWTouchableOpacity: (
                    props: ComponentProps<typeof actual.PWTouchableOpacity>,
                ) => {
                    capturedHitSlop = props.hitSlop
                    return <actual.PWTouchableOpacity {...props} />
                },
            }
        })
        const mod =
            await vi.importActual<typeof import('../PWIcon')>('../PWIcon')
        RealPWIcon = mod.PWIcon
        getCapturedProps = () => capturedProps
        getCapturedHitSlop = () => capturedHitSlop
        getCapturedStyle = () =>
            capturedProps.style as StyleProp<ViewStyle> | undefined
    })

    it('merges the pixel size and flexShrink: 0 into the forwarded style', () => {
        const expectedSize = getIconPixelSize(theme, 'md')

        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    size='md'
                />
            </ThemeProvider>,
            { bare: true },
        )

        expect(StyleSheet.flatten(getCapturedStyle())).toEqual({
            width: expectedSize,
            height: expectedSize,
            flexShrink: 0,
        })
    })

    it('lets a consumer-supplied style override win', () => {
        const expectedSize = getIconPixelSize(theme, 'md')
        const overrideStyle = { width: 99 }

        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    size='md'
                    style={overrideStyle}
                />
            </ThemeProvider>,
            { bare: true },
        )

        expect(StyleSheet.flatten(getCapturedStyle())).toEqual({
            width: 99,
            height: expectedSize,
            flexShrink: 0,
        })
    })

    // 'no-hide-descendants' is what makes RN's isSpeakingNode bail instead of
    // walking the SVG subtree — the traversal behind the accessibility ANRs.
    it('keeps a decorative icon out of the accessibility tree', () => {
        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon name='algo' />
            </ThemeProvider>,
            { bare: true },
        )

        expect(getCapturedProps()).toMatchObject({
            importantForAccessibility: 'no-hide-descendants',
            accessibilityElementsHidden: true,
        })
    })

    it('leaves a labelled icon in the accessibility tree', () => {
        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    accessibilityLabel='Algo'
                />
            </ThemeProvider>,
            { bare: true },
        )

        expect(getCapturedProps()).toMatchObject({
            accessibilityLabel: 'Algo',
        })
        expect(getCapturedProps().importantForAccessibility).toBeUndefined()
    })

    it('makes a pressable icon a named button and hides the drawing inside it', () => {
        const onPress = vi.fn()
        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    onPress={onPress}
                    accessibilityLabel='Close'
                    testID='close-icon'
                />
            </ThemeProvider>,
            { bare: true },
        )

        const button = screen.getByRole('button', { name: 'Close' })
        expect(button.getAttribute('data-testid')).toBe('close-icon')
        expect(getCapturedProps().importantForAccessibility).toBe(
            'no-hide-descendants',
        )

        fireEvent.click(button)
        expect(onPress).toHaveBeenCalledTimes(1)
    })

    it.each(['sm', 'md', 'lg', 'xxl'] as const)(
        'gives a pressable %s icon a target of at least 44 points',
        size => {
            render(
                <ThemeProvider theme={theme}>
                    <RealPWIcon
                        name='algo'
                        size={size}
                        onPress={vi.fn()}
                        accessibilityLabel='Info'
                    />
                </ThemeProvider>,
                { bare: true },
            )

            const slop = getCapturedHitSlop() as number
            expect(slop).toBeGreaterThanOrEqual(0)
            expect(
                getIconPixelSize(theme, size) + 2 * slop,
            ).toBeGreaterThanOrEqual(44)
        },
    )

    it.each([
        { allowRapidPress: undefined, presses: 1 },
        { allowRapidPress: true, presses: 2 },
    ])(
        'answers a double tap $presses time(s) when allowRapidPress is $allowRapidPress',
        ({ allowRapidPress, presses }) => {
            const onPress = vi.fn()
            render(
                <ThemeProvider theme={theme}>
                    <RealPWIcon
                        name='algo'
                        onPress={onPress}
                        allowRapidPress={allowRapidPress}
                        accessibilityLabel='Info'
                    />
                </ThemeProvider>,
                { bare: true },
            )

            fireEvent.click(screen.getByRole('button', { name: 'Info' }))
            fireEvent.click(screen.getByRole('button', { name: 'Info' }))

            expect(onPress).toHaveBeenCalledTimes(presses)
        },
    )

    it('does not forward disabled to an icon with no onPress of its own', () => {
        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    disabled={false}
                />
            </ThemeProvider>,
            { bare: true },
        )
        expect('disabled' in getCapturedProps()).toBe(false)

        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    disabled
                />
            </ThemeProvider>,
            { bare: true },
        )
        expect('disabled' in getCapturedProps()).toBe(false)
    })

    it('does not press a disabled pressable icon', () => {
        const onPress = vi.fn()
        render(
            <ThemeProvider theme={theme}>
                <RealPWIcon
                    name='algo'
                    onPress={onPress}
                    accessibilityLabel='Close'
                    disabled
                />
            </ThemeProvider>,
            { bare: true },
        )

        fireEvent.click(screen.getByRole('button', { name: 'Close' }))
        expect(onPress).not.toHaveBeenCalled()
    })
})
