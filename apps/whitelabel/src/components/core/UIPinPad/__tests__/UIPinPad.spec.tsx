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

import { useState } from 'react'
import { fireEvent, render, screen } from '@test-utils/render'
import { UIPinPad } from '../UIPinPad'

const progressLabel = (filled: number, length: number) =>
    `${filled} of ${length}`

type HarnessProps = {
    onChange: (v: string) => void
    isDisabled?: boolean
}

const Harness = ({ onChange, isDisabled }: HarnessProps) => {
    const [value, setValue] = useState('')
    return (
        <UIPinPad
            length={6}
            value={value}
            deleteLabel='Delete'
            progressLabel={progressLabel}
            isDisabled={isDisabled}
            onChange={next => {
                setValue(next)
                onChange(next)
            }}
        />
    )
}

const press = (digit: string) =>
    fireEvent.click(screen.getByTestId(`pin-key-${digit}`))

describe('UIPinPad', () => {
    it('reports a growing value, then ignores presses beyond the length', () => {
        const onChange = vi.fn()
        render(<Harness onChange={onChange} />)

        for (const digit of '123456') press(digit)
        press('7')

        expect(onChange.mock.calls.map(call => call[0])).toEqual([
            '1',
            '12',
            '123',
            '1234',
            '12345',
            '123456',
        ])
    })

    it('removes the last digit on delete', () => {
        const onChange = vi.fn()
        render(<Harness onChange={onChange} />)

        press('1')
        press('2')
        press('delete')

        expect(onChange).toHaveBeenLastCalledWith('1')
    })

    it('ignores presses while disabled', () => {
        const onChange = vi.fn()
        render(
            <Harness
                onChange={onChange}
                isDisabled
            />,
        )

        press('1')
        press('delete')

        expect(onChange).not.toHaveBeenCalled()
    })

    it('fires the biometric callback', () => {
        const onBiometricPress = vi.fn()
        render(
            <UIPinPad
                length={6}
                value='12'
                onChange={vi.fn()}
                deleteLabel='Delete'
                progressLabel={progressLabel}
                onBiometricPress={onBiometricPress}
                biometricLabel='Use biometrics'
            />,
        )

        fireEvent.click(screen.getByTestId('pin-key-biometric'))

        expect(onBiometricPress).toHaveBeenCalledTimes(1)
    })

    it('labels the icon-only keys and announces progress', () => {
        render(
            <UIPinPad
                length={6}
                value='12'
                onChange={vi.fn()}
                deleteLabel='Delete'
                progressLabel={progressLabel}
                onBiometricPress={vi.fn()}
                biometricLabel='Use biometrics'
            />,
        )

        expect(screen.getByLabelText('Delete')).toBeTruthy()
        expect(screen.getByLabelText('Use biometrics')).toBeTruthy()
        expect(screen.getByLabelText('2 of 6')).toBeTruthy()
    })

    it('exposes no biometric control without a handler', () => {
        render(
            <UIPinPad
                length={6}
                value=''
                onChange={vi.fn()}
                deleteLabel='Delete'
                progressLabel={progressLabel}
            />,
        )

        expect(screen.queryByTestId('pin-key-biometric')).toBeNull()
    })
})
