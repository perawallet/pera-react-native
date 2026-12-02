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
import { UIText } from '../../UIText'
import { UISheet } from '../UISheet'

describe('UISheet', () => {
    it('presents its title and content when open', async () => {
        render(
            <UISheet
                isOpen
                onClose={vi.fn()}
                title='Receive'
            >
                <UIText>Share your address</UIText>
            </UISheet>,
        )

        expect(await screen.findByText('Receive')).toBeTruthy()
        expect(screen.getByText('Share your address')).toBeTruthy()
    })

    it('renders nothing while closed', () => {
        render(
            <UISheet
                isOpen={false}
                onClose={vi.fn()}
                title='Receive'
            >
                <UIText>Share your address</UIText>
            </UISheet>,
        )

        expect(screen.queryByText('Receive')).toBeNull()
    })

    it('can be closed by dragging or tapping the backdrop by default', async () => {
        render(
            <UISheet
                isOpen
                onClose={vi.fn()}
            >
                <UIText>Share your address</UIText>
            </UISheet>,
        )

        const modal = await screen.findByTestId('BottomSheetModal')
        expect(modal.getAttribute('data-pan-down-to-close')).toBe('true')
        expect(
            screen
                .getByTestId('BottomSheetBackdrop')
                .getAttribute('data-press-behavior'),
        ).toBe('close')
    })

    it('offers no way to close when not dismissable', async () => {
        render(
            <UISheet
                isOpen
                isDismissable={false}
                onClose={vi.fn()}
            >
                <UIText>Accept the terms</UIText>
            </UISheet>,
        )

        const modal = await screen.findByTestId('BottomSheetModal')
        expect(modal.getAttribute('data-pan-down-to-close')).toBe('false')
        expect(
            screen
                .getByTestId('BottomSheetBackdrop')
                .getAttribute('data-press-behavior'),
        ).toBe('none')
    })
})
