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
    InvalidScopeKeyError,
    parseScopeKey,
    toScopeKey,
    type AccountChainState,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import { logger } from '@perawallet/wallet-core-shared'
import {
    deleteRecordedChainStates,
    getAllAccountChainStateRows,
    type StoredAccountChainStateRow,
} from '../db'
import {
    useAccountChainStateStore,
    type AccountChainStateSlice,
} from './accountChainState'
import { heldAddresses, moveStagedAuthorities } from './moveStagedAuthorities'
import { isAccountsStoreTrustedForDeletion, useAccountsStore } from './store'

const sliceOf = (
    rows: readonly StoredAccountChainStateRow[],
): AccountChainStateSlice => {
    const slice: Record<string, Record<string, AccountChainState>> = {}
    for (const row of rows) {
        let scope: ChainScope
        try {
            scope = parseScopeKey(row.network)
        } catch (error) {
            if (!(error instanceof InvalidScopeKeyError)) throw error
            logger.warn('Skipping a chain-state row with an unknown network', {
                network: row.network,
            })
            continue
        }
        ;(slice[toScopeKey(scope)] ??= {})[row.accountAddress] = row.chainData
    }
    return slice as AccountChainStateSlice
}

/**
 * Fills the chain-state slice from the `account_chain_state` rows, moves what the
 * accounts store still has staged, then deletes the recorded rows no account
 * holds. Entries already held win: an in-session write is newer than the read.
 * Never throws.
 */
export async function hydrateAccountChainStates({
    db = getDatabase(),
}: { db?: Database } = {}): Promise<void> {
    try {
        const rows = await getAllAccountChainStateRows({ db })

        // A store that can't be trusted may hold no accounts at all, which
        // would read as every recorded account being gone.
        const held = isAccountsStoreTrustedForDeletion()
            ? heldAddresses(useAccountsStore.getState().accounts)
            : undefined
        const isAbandoned = (row: StoredAccountChainStateRow): boolean =>
            !row.isSynced && held !== undefined && !held.has(row.accountAddress)

        useAccountChainStateStore
            .getState()
            .fillAccountChainStates(
                sliceOf(rows.filter(row => !isAbandoned(row))),
            )

        // Before the delete, so a delete that fails doesn't hold the staged
        // ones back for the session.
        await moveStagedAuthorities({ db })

        const abandoned = rows.filter(isAbandoned)
        if (abandoned.length > 0) {
            await deleteRecordedChainStates({
                db,
                accountAddresses: [
                    ...new Set(abandoned.map(row => row.accountAddress)),
                ],
            })
        }
    } catch (error) {
        logger.warn('Account chain-state hydration failed', { error })
    }
}
