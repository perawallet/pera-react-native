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

import {
    findAccountByAddressOn,
    useAccountsStore,
} from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { logger } from '@perawallet/wallet-core-shared'
import { upsertTransactions } from '../db'
import type { DatabaseSession } from '@perawallet/wallet-core-database'
import type { TransactionHistoryItem } from '../models/types'

export const persistTransactionsToDb = async (
    items: TransactionHistoryItem[],
    accountAddress: string,
    scope: ChainScope,
    session: DatabaseSession,
): Promise<void> => {
    // Removed during the read: its rows were deleted and must not come back.
    const { accounts } = useAccountsStore.getState()
    if (!findAccountByAddressOn(accounts, scope.chainId, accountAddress)) return

    try {
        await session.write(() =>
            upsertTransactions({ items, accountAddress, scope }),
        )
    } catch (error) {
        logger.warn('Failed to persist transactions to database', { error })
    }
}
