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

import { BottomSheetModalProvider } from '@gorhom/bottom-sheet'
import { render, screen } from '@test-utils/render'
import { UISheet } from '../../UISheet'
import { UIText } from '../../UIText'
import { UICover } from '../UICover'

const renderWithOpenSheet = (cover: React.ReactNode) =>
    render(
        <UICover cover={cover}>
            <BottomSheetModalProvider>
                <UIText>App</UIText>
                <UISheet
                    isOpen
                    onClose={vi.fn()}
                >
                    <UIText>Sheet</UIText>
                </UISheet>
            </BottomSheetModalProvider>
        </UICover>,
    )

describe('UICover', () => {
    it('leaves the content reachable when nothing covers it', () => {
        renderWithOpenSheet(null)

        expect(
            screen.getByText('Sheet').closest('[aria-hidden="true"]'),
        ).toBeNull()
    })

    // Sheets render at the provider's host, so the cover must wrap the
    // provider for an open sheet to stay underneath it.
    it('paints the cover above an open sheet and blocks the content under it', () => {
        renderWithOpenSheet(<UIText>Locked</UIText>)

        const sheet = screen.getByText('Sheet')
        const hiddenContent = sheet.closest('[aria-hidden="true"]')
        expect(hiddenContent).not.toBeNull()
        expect(getComputedStyle(hiddenContent!).pointerEvents).toBe('none')
        expect(
            sheet.compareDocumentPosition(screen.getByText('Locked')) &
                Node.DOCUMENT_POSITION_FOLLOWING,
        ).toBeTruthy()
    })
})
