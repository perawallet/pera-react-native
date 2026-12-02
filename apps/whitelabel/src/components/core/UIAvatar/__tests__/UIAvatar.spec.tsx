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
import CheckIcon from '../../UIIcon/icons/check.svg'
import { UIAvatar } from '../UIAvatar'

describe('UIAvatar', () => {
    it('falls back to the text when the image fails to load', () => {
        const { container } = render(
            <UIAvatar
                uri='https://example.test/a.png'
                fallbackText='AB'
            />,
        )
        expect(screen.queryByText('AB')).toBeNull()

        fireEvent.error(container.querySelector('img') as HTMLImageElement)

        expect(screen.getByText('AB')).toBeTruthy()
    })

    it('draws bundled art ahead of the image and the text', () => {
        render(
            <UIAvatar
                icon={CheckIcon}
                uri='https://example.test/a.png'
                fallbackText='AB'
            />,
        )

        expect(screen.getByTestId('ui-avatar-icon')).toBeTruthy()
        expect(screen.queryByText('AB')).toBeNull()
    })
})
