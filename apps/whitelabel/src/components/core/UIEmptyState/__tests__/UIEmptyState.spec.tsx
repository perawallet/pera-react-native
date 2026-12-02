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
import { UIEmptyState } from '../UIEmptyState'

describe('UIEmptyState', () => {
    it('shows the copy and fires the action', () => {
        const onAction = vi.fn()
        render(
            <UIEmptyState
                icon='scan'
                title='No activity yet'
                body='Transactions will show up here.'
                actionLabel='Receive'
                onAction={onAction}
            />,
        )

        fireEvent.click(screen.getByText('Receive'))

        expect(screen.getByText('No activity yet')).toBeTruthy()
        expect(screen.getByText('Transactions will show up here.')).toBeTruthy()
        expect(onAction).toHaveBeenCalledTimes(1)
    })
})
