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

import type { ComponentType } from 'react'
import {
    type LayoutChangeEvent,
    Platform,
    type StyleProp,
    StyleSheet,
    type TextInputProps,
    type TextStyle,
} from 'react-native'
import * as rneui from '@rneui/themed'
import { act, render, fireEvent, screen } from '@test-utils/render'
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { PWInput, getSensitiveInputProps } from '../PWInput'
import * as webInputPlatform from '../inputPlatform.web'

const originalOS = Platform.OS

// vitest doesn't resolve `.web.ts` twins, so the web cases swap them in here.
const inputPlatform = vi.hoisted(() => ({
    inputFocusRingReset: null as object | null,
    isVisibilityToggleAlwaysMounted: false,
    sheetTextInputComponent: undefined as
        | ComponentType<TextInputProps>
        | undefined,
}))
vi.mock('../inputPlatform', () => inputPlatform)

describe('PWInput', () => {
    // Retrying with simpler test case for input
    it('handles input events', () => {
        const onChangeText = vi.fn()
        render(
            <PWInput
                placeholder='test'
                onChangeText={onChangeText}
            />,
        )
        fireEvent.change(screen.getByPlaceholderText('test'), {
            target: { value: 'hello' },
        })
        expect(onChangeText).toHaveBeenCalledWith('hello')
    })

    describe('label', () => {
        it('shows its label through PWInputLabel', () => {
            render(
                <PWInput
                    label='Name'
                    testID='name'
                />,
            )

            expect(screen.getByTestId('name-label')).toHaveProperty(
                'textContent',
                'Name',
            )
        })

        it('renders no label for an empty label', () => {
            render(
                <PWInput
                    label=''
                    testID='name'
                />,
            )

            expect(screen.queryByTestId('name-label')).toBeNull()
        })
    })

    // `isDisabled` is deliberately untested here: the suite mocks @rneui's
    // Input with a plain <input> that wires onChange unconditionally
    // (vitest.setup.ts), so neither `editable` nor the dim style is observable.
    // The locked-field behaviour is covered where it has meaning: the
    // personal-details screen spec asserts the isXLocked flags.

    describe('showVisibilityToggle', () => {
        it('wires the reveal toggle as a right icon only while focused', () => {
            render(
                <PWInput
                    placeholder='pw'
                    secureTextEntry
                    showVisibilityToggle
                    testID='pw'
                />,
            )
            const input = screen.getByPlaceholderText('pw')

            // No toggle until the field is focused.
            expect(input.getAttribute('righticon')).toBeNull()

            fireEvent.focus(input)
            expect(
                screen.getByPlaceholderText('pw').getAttribute('righticon'),
            ).toBeTruthy()

            // Blurring hides it again.
            fireEvent.blur(input)
            expect(
                screen.getByPlaceholderText('pw').getAttribute('righticon'),
            ).toBeNull()
        })

        it('wires no toggle when showVisibilityToggle is not set', () => {
            render(
                <PWInput
                    placeholder='plain'
                    secureTextEntry
                    testID='plain'
                />,
            )
            fireEvent.focus(screen.getByPlaceholderText('plain'))

            expect(
                screen.getByPlaceholderText('plain').getAttribute('righticon'),
            ).toBeNull()
        })

        describe('on web', () => {
            afterEach(async () => {
                vi.restoreAllMocks()
                Object.assign(
                    inputPlatform,
                    await vi.importActual('../inputPlatform'),
                )
            })

            it('keeps the visibility toggle mounted regardless of focus', () => {
                Object.assign(inputPlatform, webInputPlatform)
                render(
                    <PWInput
                        placeholder='pw-web'
                        value='secret'
                        onChangeText={() => {}}
                        secureTextEntry
                        showVisibilityToggle
                    />,
                )
                const input = screen.getByPlaceholderText('pw-web')
                expect(input.getAttribute('righticon')).toBeTruthy()

                // Unlike the non-web case, blurring must not hide the toggle.
                fireEvent.blur(input)
                expect(
                    screen
                        .getByPlaceholderText('pw-web')
                        .getAttribute('righticon'),
                ).toBeTruthy()
            })

            it('leaves the input component unset when isInBottomSheet is set', () => {
                Object.assign(inputPlatform, webInputPlatform)
                let receivedInputComponent: unknown = 'unset'
                vi.spyOn(rneui, 'Input').mockImplementation(((props: {
                    InputComponent?: ComponentType<TextInputProps>
                }) => {
                    receivedInputComponent = props.InputComponent
                    return null
                }) as never)
                render(<PWInput isInBottomSheet />)

                expect(receivedInputComponent).toBeUndefined()
            })
        })
    })

    describe('isInBottomSheet', () => {
        const SheetInput = (() => null) as ComponentType<TextInputProps>
        const ExplicitInput = (() => null) as ComponentType<TextInputProps>
        // The shared rneui mock drops `InputComponent`, so capture what PWInput hands it.
        let receivedInputComponent: ComponentType<TextInputProps> | undefined

        beforeEach(() => {
            inputPlatform.sheetTextInputComponent = SheetInput
            receivedInputComponent = undefined
            vi.spyOn(rneui, 'Input').mockImplementation(((props: {
                InputComponent?: ComponentType<TextInputProps>
            }) => {
                receivedInputComponent = props.InputComponent
                return null
            }) as never)
        })

        afterEach(() => {
            inputPlatform.sheetTextInputComponent = undefined
            vi.restoreAllMocks()
        })

        it('renders the field through the sheet input', () => {
            render(<PWInput isInBottomSheet />)

            expect(receivedInputComponent).toBe(SheetInput)
        })

        it('lets an explicit InputComponent win', () => {
            render(
                <PWInput
                    isInBottomSheet
                    InputComponent={ExplicitInput}
                />,
            )

            expect(receivedInputComponent).toBe(ExplicitInput)
        })

        it('does not use the sheet input without the prop', () => {
            render(<PWInput />)

            expect(receivedInputComponent).toBeUndefined()
        })
    })

    describe('adjustsFontSizeToFit', () => {
        type ReceivedProps = {
            onLayout?: (event: LayoutChangeEvent) => void
            inputStyle?: StyleProp<TextStyle>
        }
        const LONG_VALUE = '1'.repeat(100)
        // React drops unknown boolean attributes from the DOM, so read what
        // PWInput hands to RNEInput instead.
        let receivedProps: ReceivedProps

        const layout = (width: number) =>
            act(() => {
                receivedProps.onLayout?.({
                    nativeEvent: { layout: { x: 0, y: 0, width, height: 0 } },
                } as LayoutChangeEvent)
            })
        const fontSize = () =>
            StyleSheet.flatten(receivedProps.inputStyle).fontSize!

        beforeEach(() => {
            receivedProps = {}
            vi.spyOn(rneui, 'Input').mockImplementation(((
                props: ReceivedProps,
            ) => {
                receivedProps = props
                return null
            }) as never)
        })

        afterEach(() => {
            vi.restoreAllMocks()
        })

        it('keeps both font-fit props off the native input', () => {
            render(
                <PWInput
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                />,
            )

            expect(receivedProps).not.toHaveProperty('adjustsFontSizeToFit')
            expect(receivedProps).not.toHaveProperty('minimumFontScale')
        })

        it('shrinks a long value down to half the base size by default', () => {
            render(
                <PWInput
                    variant='h2'
                    value={LONG_VALUE}
                    adjustsFontSizeToFit
                />,
            )
            const base = fontSize()

            layout(120)

            expect(fontSize()).toBeCloseTo(base * 0.5)
        })

        it('shrinks down to a custom minimum', () => {
            render(
                <PWInput
                    variant='h2'
                    value={LONG_VALUE}
                    adjustsFontSizeToFit
                    minimumFontScale={0.7}
                />,
            )
            const base = fontSize()

            layout(120)

            expect(fontSize()).toBeCloseTo(base * 0.7)
        })

        it('grows back when the value gets shorter', () => {
            const { rerender } = render(
                <PWInput
                    variant='h2'
                    value={LONG_VALUE}
                    adjustsFontSizeToFit
                />,
            )
            const base = fontSize()
            layout(120)

            rerender(
                <PWInput
                    variant='h2'
                    value='1.5'
                    adjustsFontSizeToFit
                />,
            )

            expect(fontSize()).toBe(base)
        })

        it('refits when the field width changes', () => {
            render(
                <PWInput
                    variant='h2'
                    value={'1'.repeat(15)}
                    adjustsFontSizeToFit
                />,
            )
            const base = fontSize()

            layout(1000)
            expect(fontSize()).toBe(base)

            layout(120)
            expect(fontSize()).toBeLessThan(base)
        })

        it('leaves the font alone without adjustsFontSizeToFit', () => {
            const { rerender } = render(
                <PWInput
                    variant='h2'
                    value='1'
                />,
            )
            const base = fontSize()

            rerender(
                <PWInput
                    variant='h2'
                    value={LONG_VALUE}
                    minimumFontScale={0.7}
                />,
            )

            expect(receivedProps.onLayout).toBeUndefined()
            expect(receivedProps).not.toHaveProperty('minimumFontScale')
            expect(fontSize()).toBe(base)
        })
    })

    describe('showErrorOnBlur', () => {
        it('withholds the error until the field has been blurred once', () => {
            render(
                <PWInput
                    placeholder='field'
                    showErrorOnBlur
                    renderErrorMessage
                    errorMessage='Required'
                />,
            )
            const input = screen.getByPlaceholderText('field')

            // Suppressed before the first blur, even though errorMessage is set.
            expect(input.getAttribute('errormessage')).toBeNull()

            fireEvent.blur(input)
            expect(
                screen
                    .getByPlaceholderText('field')
                    .getAttribute('errormessage'),
            ).toBe('Required')
        })

        it('shows the error immediately when showErrorOnBlur is not set', () => {
            render(
                <PWInput
                    placeholder='plain-err'
                    renderErrorMessage
                    errorMessage='Required'
                />,
            )
            expect(
                screen
                    .getByPlaceholderText('plain-err')
                    .getAttribute('errormessage'),
            ).toBe('Required')
        })
    })

    it('forwards spellCheck to the underlying input', () => {
        render(
            <PWInput
                placeholder='spell-check'
                spellCheck={false}
            />,
        )

        expect(
            screen
                .getByPlaceholderText('spell-check')
                .getAttribute('spellcheck'),
        ).toBe('false')
    })

    describe('isSensitive', () => {
        afterEach(() => {
            Platform.OS = originalOS
        })

        it.each([
            ['ios', 'ascii-capable'],
            ['android', 'visible-password'],
        ] as const)(
            'turns off keyboard learning, suggestions and autofill on %s',
            (os, keyboardType) => {
                Platform.OS = os

                expect(getSensitiveInputProps()).toEqual({
                    autoCapitalize: 'none',
                    autoCorrect: false,
                    spellCheck: false,
                    autoComplete: 'off',
                    keyboardType,
                })
            },
        )

        it('leaves out the visible-password keyboard on a secure Android field', () => {
            Platform.OS = 'android'

            const props = getSensitiveInputProps({ isSecureTextEntry: true })

            expect(props).not.toHaveProperty('keyboardType')
            expect(props).toMatchObject({
                autoCapitalize: 'none',
                autoCorrect: false,
                spellCheck: false,
                autoComplete: 'off',
            })
        })

        it('keeps the ascii-capable keyboard on a secure iOS field', () => {
            Platform.OS = 'ios'

            expect(
                getSensitiveInputProps({ isSecureTextEntry: true }),
            ).toMatchObject({ keyboardType: 'ascii-capable' })
        })

        it('does not set a keyboard type on a secure Android field', () => {
            Platform.OS = 'android'
            render(
                <PWInput
                    placeholder='pw'
                    secureTextEntry
                    isSensitive
                />,
            )
            const input = screen.getByPlaceholderText('pw')

            expect(input.getAttribute('keyboardtype')).toBeNull()
            expect(input.getAttribute('spellcheck')).toBe('false')
        })

        it('applies that set to the field, letting an explicit prop win', () => {
            render(
                <PWInput
                    placeholder='secret'
                    isSensitive
                    autoComplete='one-time-code'
                />,
            )
            const input = screen.getByPlaceholderText('secret')

            expect(input.getAttribute('spellcheck')).toBe('false')
            expect(input.getAttribute('keyboardtype')).toBe('ascii-capable')
            expect(input.getAttribute('autocomplete')).toBe('one-time-code')
        })
    })
})
