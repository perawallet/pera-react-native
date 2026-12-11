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
import { fireEvent, render, screen } from '@test-utils/render'
import { ContactPhotoPicker } from '../ContactPhotoPicker'

describe('ContactPhotoPicker', () => {
    it('shows the person placeholder with a plus badge while there is no photo', () => {
        render(<ContactPhotoPicker onPress={vi.fn()} />)

        expect(screen.getByTestId('icon-person')).toBeTruthy()
        expect(screen.getByTestId('icon-plus')).toBeTruthy()
        expect(
            screen.getByLabelText('contacts.edit_contact.add_photo'),
        ).toBeTruthy()
    })

    it('shows the photo with a pen badge once one is set', () => {
        render(
            <ContactPhotoPicker
                imageUri='file://photo.jpg'
                onPress={vi.fn()}
            />,
        )

        expect(screen.queryByTestId('icon-person')).toBeNull()
        expect(screen.queryByTestId('icon-plus')).toBeNull()
        expect(screen.getByTestId('icon-pen-solid')).toBeTruthy()
        expect(
            screen.getByLabelText('contacts.edit_contact.change_photo'),
        ).toBeTruthy()
    })

    it.each(['icon-person', 'icon-plus'])(
        'calls onPress once when %s is pressed',
        testId => {
            const onPress = vi.fn()
            render(<ContactPhotoPicker onPress={onPress} />)

            fireEvent.click(screen.getByTestId(testId))

            expect(onPress).toHaveBeenCalledTimes(1)
        },
    )

    it('has no visible label text', () => {
        render(<ContactPhotoPicker onPress={vi.fn()} />)

        expect(screen.queryByText('contacts.edit_contact.add_photo')).toBeNull()
    })
})
