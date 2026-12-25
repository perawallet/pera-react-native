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

import { describe, expect, it, vi } from 'vitest'
import { render, screen } from '@test-utils/render'
import { ConnectAccountHeader } from '@modules/card/components/ConnectAccountHeader'

vi.mock('@modules/bottom-sheet', async importOriginal => ({
    ...(await importOriginal<typeof import('@modules/bottom-sheet')>()),
    useBottomSheetResult: () => ({ resolve: vi.fn(), dismiss: vi.fn() }),
}))

describe('Flow: choosing an account for the card', () => {
    it('When a screen reader reaches the create button, then it reads the title shown on it', () => {
        render(<ConnectAccountHeader />)

        const button = screen.getByTestId('card_connect_create_account_button')

        expect(button.textContent).toBe(
            'peraCard.connect_account.create_account',
        )
        expect(button.getAttribute('aria-label')).toBeNull()
    })
})
