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
import type { DatabaseSession } from '@perawallet/wallet-core-database'
import type { TransactionHistoryItem } from '../../models/types'

const mocks = vi.hoisted(() => ({
    accounts: [] as { address: string }[],
    upsertTransactions: vi.fn(async () => undefined),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    findAccountByAddressOn: (
        accounts: { address: string }[],
        _chainId: string,
        address: string,
    ) => accounts.find(account => account.address === address),
    useAccountsStore: { getState: () => ({ accounts: mocks.accounts }) },
}))
vi.mock('../../db', () => ({ upsertTransactions: mocks.upsertTransactions }))

import { persistTransactionsToDb } from '../useTransactionHistoryDb'

const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
const items = [{ id: 'TX' } as TransactionHistoryItem]
const session = {
    write: vi.fn(<T>(task: () => Promise<T>) => task()),
} as unknown as DatabaseSession

describe('persistTransactionsToDb', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.accounts = []
    })

    it('saves a page for an account that is held by the time it arrives', async () => {
        mocks.accounts = [{ address: 'ACCT1' }]

        await persistTransactionsToDb(items, 'ACCT1', scope, session)

        expect(mocks.upsertTransactions).toHaveBeenCalledExactlyOnceWith({
            items,
            accountAddress: 'ACCT1',
            scope,
        })
    })

    it('saves nothing for an account removed while its page was read', async () => {
        mocks.accounts = [{ address: 'ACCT2' }]

        await persistTransactionsToDb(items, 'ACCT1', scope, session)

        expect(session.write).not.toHaveBeenCalled()
        expect(mocks.upsertTransactions).not.toHaveBeenCalled()
    })
})
