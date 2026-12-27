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
import { fireEvent, render, screen } from '@test-utils/render'
import { PWSlideToConfirm } from '../PWSlideToConfirm'

vi.mock('lottie-react-native', () => ({
    default: ({
        testID,
        autoPlay,
    }: {
        testID?: string
        autoPlay?: boolean
    }) => (
        <div
            data-testid={testID}
            data-auto-play={String(autoPlay)}
        />
    ),
}))

vi.mock('@assets/animations/pera-transaction-loading.json', () => ({
    default: {},
}))

describe('PWSlideToConfirm', () => {
    it('renders the title when idle', () => {
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={vi.fn()}
            />,
        )

        expect(screen.getAllByText('Slide To Confirm').length).toBeGreaterThan(
            0,
        )
    })

    it('is one named button to a screen reader, and a touch tap does not confirm', () => {
        const onConfirm = vi.fn()
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={onConfirm}
                testID='slider'
            />,
        )

        const slider = screen.getByTestId('slider')
        expect(slider.getAttribute('accessibilityrole')).toBe('button')
        expect(slider.getAttribute('accessibilitylabel')).toBe(
            'Slide To Confirm',
        )

        fireEvent.click(slider)

        expect(onConfirm).not.toHaveBeenCalled()
    })

    it('plays the Pera lottie animation while loading', () => {
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={vi.fn()}
                isLoading
            />,
        )

        expect(
            screen.getByTestId('pw-slide-to-confirm-lottie').dataset.autoPlay,
        ).toBe('true')
    })

    it('keeps the faded-out lottie animation paused while idle', () => {
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={vi.fn()}
            />,
        )

        expect(
            screen.getByTestId('pw-slide-to-confirm-lottie').dataset.autoPlay,
        ).toBe('false')
    })

    it('mounts the check icon when confirmed', () => {
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={vi.fn()}
                isConfirmed
            />,
        )

        expect(screen.getByTestId('pw-slide-to-confirm-check')).toBeTruthy()
    })

    it('keeps the check icon mounted when both loading and confirmed are set', () => {
        render(
            <PWSlideToConfirm
                title='Slide To Confirm'
                onConfirm={vi.fn()}
                isLoading
                isConfirmed
            />,
        )

        expect(screen.getByTestId('pw-slide-to-confirm-check')).toBeTruthy()
    })
})
