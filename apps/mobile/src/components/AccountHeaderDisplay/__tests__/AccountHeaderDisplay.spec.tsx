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
import { describe, expect, it, vi } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { AccountHeaderDisplay } from '../AccountHeaderDisplay'

vi.mock('../useAccountHeaderDisplay', () => ({
    useAccountHeaderDisplay: () => ({ shouldShowSecondaryLabel: true }),
}))

vi.mock('@components/AccountDisplay/useAccountDisplay', () => ({
    useAccountDisplay: () => ({
        displayName: 'Main account',
        secondaryText: 'ABCDE...WXYZ',
        renderSecondary: true,
        showTypeAsSecondary: false,
        showBackupBadge: false,
        chainId: 'algorand',
    }),
}))

vi.mock('@components/AccountIcon', () => ({
    AccountIcon: () => null,
}))

const ACCOUNT: WalletAccount = {
    id: 'account-1',
    name: 'Main account',
    custody: { kind: 'watch' },
    chains: { algorand: { address: 'A'.repeat(58) } },
}

describe('AccountHeaderDisplay', () => {
    it('shows the account name and its address line', () => {
        render(<AccountHeaderDisplay account={ACCOUNT} />)

        expect(screen.getByText('Main account')).toBeTruthy()
        expect(screen.getByText('ABCDE...WXYZ')).toBeTruthy()
    })

    it('shows the chevron by default and leaves it out when asked', () => {
        const { unmount } = render(<AccountHeaderDisplay account={ACCOUNT} />)
        expect(screen.getByTestId('icon-chevron-right')).toBeTruthy()
        unmount()

        render(
            <AccountHeaderDisplay
                account={ACCOUNT}
                showChevron={false}
            />,
        )
        expect(screen.queryByTestId('icon-chevron-right')).toBeNull()
    })
})
