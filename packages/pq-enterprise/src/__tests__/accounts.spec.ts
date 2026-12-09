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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { PqeWallet } from '@perawallet/wallet-extension-pq-enterprise'
import { addPqeAccounts } from '../accounts'

const store = vi.hoisted(() => ({
    accounts: [] as unknown[],
    addAccount: vi.fn((account: unknown) => account),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<object>()),
    useAccountsStore: { getState: () => store },
}))

const wallet = { id: 'wal_1', name: 'Treasury', address: 'ADDR' } as PqeWallet

describe('addPqeAccounts', () => {
    beforeEach(() => {
        store.accounts = []
        store.addAccount.mockClear()
    })

    it('adds the wallet as a PQ Enterprise account on Algorand', () => {
        const [account] = addPqeAccounts([wallet])

        expect(account).toMatchObject({
            name: 'Treasury',
            custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
            chains: { algorand: { address: 'ADDR' } },
        })
        expect(store.addAccount).toHaveBeenCalledOnce()
    })

    it('returns the account already holding the wallet instead of adding it twice', () => {
        const held = {
            id: 'acc_1',
            custody: { kind: 'pqEnterprise', walletId: 'wal_1' },
            chains: {},
        }
        store.accounts = [held]

        expect(addPqeAccounts([wallet])).toEqual([held])
        expect(store.addAccount).not.toHaveBeenCalled()
    })
})
