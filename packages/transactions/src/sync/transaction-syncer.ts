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
import { openDatabaseSession } from '@perawallet/wallet-core-database'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    fetchMoreTransactions,
    fetchTransactionHistory,
    hasCachedHistoryRows,
    healCachedRows,
} from '../history-adapter'
import {
    clearTransactionRoundTimes,
    getLatestTransactionRoundTime,
    upsertTransactions,
} from '../db'

// The endpoint's ceiling. A Pera page URL carries it on to every later page.
const CATCH_UP_PAGE_SIZE = 100

// Pages load one after another and the next sync waits for them.
const MAX_CATCH_UP_PAGES = 10

export async function fetchAndPersistTransactions(
    address: string,
    scope: ChainScope,
): Promise<void> {
    // Such a chain's History reads the backend on demand; there is no cache to fill.
    if (!hasCachedHistoryRows(scope.chainId)) return

    const session = openDatabaseSession()
    const latestRoundTime = await getLatestTransactionRoundTime({
        accountAddress: address,
        scope,
    })

    let afterTime: Optional<string>
    if (latestRoundTime !== null) {
        // Fetch only transactions newer than what we have
        // Add 1 second to avoid re-fetching the latest transaction
        afterTime = new Date((latestRoundTime + 1) * 1000)
            .toISOString()
            .split('T')[0]
    }

    let page = await fetchTransactionHistory({
        accountAddress: address,
        scope,
        afterTime,
        limit: latestRoundTime === null ? undefined : CATCH_UP_PAGE_SIZE,
    })
    const transactions = [...page.transactions]

    // A first sync has nothing to connect to: History pages below it on demand.
    if (latestRoundTime !== null) {
        const isGapOpen = () =>
            !page.transactions.some(tx => tx.roundTime < latestRoundTime)

        for (
            let pageCount = 1;
            page.pagination.nextUrl !== null && isGapOpen();
            pageCount++
        ) {
            if (pageCount === MAX_CATCH_UP_PAGES) {
                // Before the write below, so an interruption can't leave the
                // old rows under a gap. History pages down from the new ones.
                await session.write(() =>
                    clearTransactionRoundTimes({
                        accountAddress: address,
                        scope,
                    }),
                )
                break
            }
            session.assertOpen()
            page = await fetchMoreTransactions({
                url: page.pagination.nextUrl,
                accountAddress: address,
                scope,
                afterTime,
                limit: CATCH_UP_PAGE_SIZE,
            })
            transactions.push(...page.transactions)
        }
    }

    // Removed during the read: its rows were deleted and must not come back.
    const { accounts } = useAccountsStore.getState()
    if (!findAccountByAddressOn(accounts, scope.chainId, address)) return

    if (transactions.length > 0) {
        await session.write(() =>
            upsertTransactions({
                // Oldest first, and only once every page is in: the newest stored
                // row is the next sync's cursor, so a hole below it is never filled.
                items: transactions.reverse(),
                accountAddress: address,
                scope,
            }),
        )
    }

    await healCachedRows(address, scope)
}
