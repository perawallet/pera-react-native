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
import { UIPinPad, type UIPinPadProps } from '../UIPinPad'

const progressLabel = (filled: number, length: number) =>
    `${filled} of ${length}`

const renderPad = (props: Partial<UIPinPadProps> = {}) =>
    render(
        <UIPinPad
            length={6}
            filledCount={0}
            onDigit={vi.fn()}
            onDelete={vi.fn()}
            deleteLabel='Delete'
            progressLabel={progressLabel}
            {...(props as object)}
        />,
    )

const press = (key: string) =>
    fireEvent.click(screen.getByTestId(`pin-key-${key}`))

describe('UIPinPad', () => {
    it('reports each digit and the delete key', () => {
        const onDigit = vi.fn()
        const onDelete = vi.fn()
        renderPad({ onDigit, onDelete })

        press('1')
        press('0')
        press('delete')

        expect(onDigit.mock.calls).toEqual([['1'], ['0']])
        expect(onDelete).toHaveBeenCalledTimes(1)
    })

    it('ignores digits once every dot is filled', () => {
        const onDigit = vi.fn()
        renderPad({ onDigit, filledCount: 6 })

        press('7')

        expect(onDigit).not.toHaveBeenCalled()
    })

    it('ignores presses while disabled', () => {
        const onDigit = vi.fn()
        const onDelete = vi.fn()
        renderPad({ onDigit, onDelete, isDisabled: true })

        press('1')
        press('delete')

        expect(onDigit).not.toHaveBeenCalled()
        expect(onDelete).not.toHaveBeenCalled()
    })

    it('fires the biometric callback', () => {
        const onBiometricPress = vi.fn()
        renderPad({ onBiometricPress, biometricLabel: 'Use biometrics' })

        press('biometric')

        expect(onBiometricPress).toHaveBeenCalledTimes(1)
    })

    it('labels the icon-only keys and announces progress', () => {
        renderPad({
            filledCount: 2,
            onBiometricPress: vi.fn(),
            biometricLabel: 'Use biometrics',
        })

        expect(screen.getByLabelText('Delete')).toBeTruthy()
        expect(screen.getByLabelText('Use biometrics')).toBeTruthy()
        expect(screen.getByLabelText('2 of 6')).toBeTruthy()
    })

    it('exposes no biometric control without a handler', () => {
        renderPad()

        expect(screen.queryByTestId('pin-key-biometric')).toBeNull()
    })
})
