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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useAccountsStore } from '@perawallet/wallet-core-accounts'
import { createLeftoverDataRetry } from '../leftoverDataRetry'

// The global mock's store can't be subscribed to.
vi.unmock('@perawallet/wallet-core-accounts')

const mockClearWalletDatabase = vi.hoisted(() => vi.fn())
vi.mock('@hooks/clearWalletDatabase', () => ({
    clearWalletDatabase: mockClearWalletDatabase,
}))

const addAccount = () =>
    useAccountsStore.setState({
        accounts: [
            {
                id: 'new',
                name: 'New',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'NEW_ADDRESS' } },
            },
        ],
    })

const removeAccounts = () => useAccountsStore.setState({ accounts: [] })

describe('createLeftoverDataRetry', () => {
    beforeEach(() => {
        removeAccounts()
        mockClearWalletDatabase.mockReset().mockResolvedValue(true)
    })

    afterEach(removeAccounts)

    it('clears everything but the phishing lists', async () => {
        const retry = createLeftoverDataRetry()

        await expect(retry.run()).resolves.toBe('cleared')

        expect(mockClearWalletDatabase).toHaveBeenCalledWith(
            expect.objectContaining({
                keep: ['phishing_list_domains', 'phishing_list_addresses'],
            }),
        )
    })

    it('can be run again after a failure', async () => {
        mockClearWalletDatabase.mockResolvedValueOnce(false)
        const retry = createLeftoverDataRetry()

        await expect(retry.run()).resolves.toBe('failed')
        await expect(retry.run()).resolves.toBe('cleared')
    })

    it('is refused when an account exists, and stays refused once it is gone', async () => {
        const retry = createLeftoverDataRetry()

        addAccount()
        removeAccounts()

        expect(retry.isRevoked()).toBe(true)
        await expect(retry.run()).resolves.toBe('refused')
        expect(mockClearWalletDatabase).not.toHaveBeenCalled()
    })

    it('is refused from the start when an account is already there', async () => {
        addAccount()

        const retry = createLeftoverDataRetry()

        await expect(retry.run()).resolves.toBe('refused')
        expect(mockClearWalletDatabase).not.toHaveBeenCalled()
    })

    it('stops clearing and is refused when an account appears mid-run', async () => {
        const answers: boolean[] = []
        mockClearWalletDatabase.mockImplementation(
            async ({ canContinue }: { canContinue: () => boolean }) => {
                answers.push(canContinue())
                addAccount()
                answers.push(canContinue())
                return true
            },
        )
        const retry = createLeftoverDataRetry()

        await expect(retry.run()).resolves.toBe('refused')

        expect(answers).toEqual([true, false])
    })

    it('is refused after it is disposed, however often', async () => {
        const retry = createLeftoverDataRetry()

        retry.dispose()
        retry.dispose()

        await expect(retry.run()).resolves.toBe('refused')
        expect(mockClearWalletDatabase).not.toHaveBeenCalled()
    })
})
