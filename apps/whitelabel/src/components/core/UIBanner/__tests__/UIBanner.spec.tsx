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

import { TouchableOpacity } from 'react-native'
import { fireEvent, render, screen } from '@test-utils/render'
import { UIBanner } from '../UIBanner'

describe('UIBanner', () => {
    it('shows its copy and fires the action', () => {
        const onAction = vi.fn()
        render(
            <UIBanner
                tone='warning'
                title='Back up your wallet'
                body='Write down your recovery phrase.'
                actionLabel='Back up'
                onAction={onAction}
            />,
        )

        fireEvent.click(screen.getByText('Back up'))

        expect(screen.getByText('Back up your wallet')).toBeTruthy()
        expect(
            screen.getByText('Write down your recovery phrase.'),
        ).toBeTruthy()
        expect(onAction).toHaveBeenCalledTimes(1)
    })

    it('gives the one-line action a touch target larger than its text', () => {
        render(
            <UIBanner
                tone='info'
                title='Back up your wallet'
                actionLabel='Back up'
                onAction={vi.fn()}
            />,
        )

        const props = vi.mocked(TouchableOpacity).mock.lastCall![0] as {
            hitSlop: { top: number; bottom: number }
        }
        expect(props.hitSlop.top).toBeGreaterThan(0)
        expect(props.hitSlop.bottom).toBeGreaterThan(0)
    })
})
