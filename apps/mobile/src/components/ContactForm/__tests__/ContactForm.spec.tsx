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
import { useForm } from 'react-hook-form'
import { fireEvent, render, screen } from '@test-utils/render'
import { ContactForm } from '../ContactForm'

type FormValues = { name: string }

type HarnessProps = Omit<
    React.ComponentProps<typeof ContactForm<FormValues>>,
    'control'
>

const Harness = (props: HarnessProps) => {
    const { control } = useForm<FormValues>({ defaultValues: { name: '' } })
    return (
        <ContactForm<FormValues>
            control={control}
            {...props}
        />
    )
}

const baseProps = {
    address: 'PARTICIPANT',
    nameLabel: 'Name',
    addressLabel: 'Algorand address',
    onPickImage: vi.fn(),
}

// The RNE Input mock renders a field's label as a sibling of its <input>.
const getInputs = () => [
    screen.getByTestId('contact_name_input'),
    screen.getByTestId('contact_address_input'),
]

describe('ContactForm', () => {
    it('renders the name input first and a read-only address second', () => {
        render(<Harness {...baseProps} />)
        const inputs = getInputs()
        expect(inputs[0].previousElementSibling).toBe(screen.getByText('Name'))
        expect(inputs[1].previousElementSibling).toBe(
            screen.getByText('Algorand address'),
        )
        expect(inputs[1].getAttribute('value')).toBe('PARTICIPANT')
    })

    it('renders the address section in place of the read-only address', () => {
        render(
            <Harness
                {...baseProps}
                addressSection={<input data-testid='address_section' />}
            />,
        )
        expect(screen.getByTestId('address_section')).toBeTruthy()
        expect(screen.queryByTestId('contact_address_input')).toBeNull()
    })

    it('renders no "add photo" text', () => {
        render(<Harness {...baseProps} />)
        expect(screen.queryByText('contacts.edit_contact.add_photo')).toBeNull()
    })

    it('shows the change badge once a photo is set', () => {
        render(
            <Harness
                {...baseProps}
                imageUri='file://photo.jpg'
            />,
        )
        expect(screen.getByTestId('icon-pen-solid')).toBeTruthy()
    })

    it('invokes onPickImage when the shared photo picker is pressed', () => {
        const onPickImage = vi.fn()
        render(
            <Harness
                {...baseProps}
                onPickImage={onPickImage}
            />,
        )
        fireEvent.click(screen.getByTestId('contact_photo_picker'))
        expect(onPickImage).toHaveBeenCalledTimes(1)
    })
})
