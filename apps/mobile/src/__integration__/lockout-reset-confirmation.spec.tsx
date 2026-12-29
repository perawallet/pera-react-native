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

// Runs the real lockout view against the real wipe: one tap on "Reset All
// Data" must leave the accounts alone until the confirmation is completed.

import {
    afterAll,
    beforeAll,
    afterEach,
    describe,
    expect,
    it,
    vi,
} from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'

vi.unmock('@perawallet/wallet-extension-platform-driver')
vi.unmock('@perawallet/wallet-extension-platform')

import {
    rehydrateAccountsStore,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { render } from '@test-utils/render'
import {
    setupTestDatabase,
    teardownTestDatabase,
} from '@test-utils/database-setup'
import { readPendingWipe } from '@hooks/useDeleteAllData'
import { LockoutView } from '@modules/security/components/AutoLockGuard/LockoutView'
import { useAutoLockListener } from '@modules/security/components/AutoLockGuard/useAutoLockListener'

const LockoutHarness = () => {
    const { handleResetData } = useAutoLockListener()
    return (
        <LockoutView
            remainingSeconds={30}
            onResetData={handleResetData}
        />
    )
}

const seedAccount = () =>
    useAccountsStore.getState().setAccounts([
        {
            id: 'real-account',
            name: 'Savings',
            custody: { kind: 'watch' },
            chains: { algorand: { address: 'REAL_ACCOUNT_ADDRESS' } },
        },
    ])

describe('Flow: Reset All Data from the lockout screen', () => {
    beforeAll(async () => {
        await setupTestDatabase()
        await rehydrateAccountsStore()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        getProvider().keyValueStorage.removeItem('wipe-in-progress')
    })

    afterAll(async () => {
        await teardownTestDatabase()
    })

    it('Given the lockout screen, when Reset All Data is tapped once, then the confirmation shows and the accounts are untouched', async () => {
        seedAccount()
        render(<LockoutHarness />)

        fireEvent.click(screen.getByTestId('security_lockout_reset_button'))

        expect(screen.getByTestId('security_lockout_confirm_view')).toBeTruthy()
        expect(readPendingWipe()).toBeNull()
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
        await waitFor(() =>
            expect(
                screen.queryByTestId('security_lockout_unimported_warning'),
            ).toBeNull(),
        )
    })

    it('Given Pera 6 accounts never imported, when Reset All Data is tapped, then the confirmation says they are deleted too', async () => {
        const { migration } = getProvider()
        vi.spyOn(migration, 'hasLegacyData').mockResolvedValue(true)
        const readSteps = vi
            .spyOn(migration, 'getCompletedStepVersions')
            .mockResolvedValue({})
        seedAccount()
        render(<LockoutHarness />)

        fireEvent.click(screen.getByTestId('security_lockout_reset_button'))

        // The warning also shows while the check is pending, so let it answer.
        await waitFor(() => expect(readSteps).toHaveBeenCalled())
        await act(async () => {})
        expect(
            screen.getByTestId('security_lockout_unimported_warning'),
        ).toBeTruthy()
    })

    it('Given the confirmation, when it is cancelled, then the lockout screen returns and the accounts are untouched', () => {
        seedAccount()
        render(<LockoutHarness />)
        fireEvent.click(screen.getByTestId('security_lockout_reset_button'))

        fireEvent.click(screen.getByTestId('security_lockout_cancel_button'))

        expect(screen.getByTestId('security_lockout_countdown')).toBeTruthy()
        expect(screen.queryByTestId('security_lockout_confirm_view')).toBeNull()
        expect(readPendingWipe()).toBeNull()
        expect(useAccountsStore.getState().accounts).toHaveLength(1)
    })

    it('Given the confirmation, when it is completed, then every account is deleted', async () => {
        seedAccount()
        render(<LockoutHarness />)
        fireEvent.click(screen.getByTestId('security_lockout_reset_button'))

        fireEvent.click(screen.getByTestId('security_lockout_confirm_slide'))

        expect(readPendingWipe()).toBe('delete-all')
        await waitFor(() =>
            expect(useAccountsStore.getState().accounts).toEqual([]),
        )
    })
})
