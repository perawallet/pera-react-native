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
    CHAIN_IDS,
    InvalidScopeKeyError,
    parseScopeKey,
    toScopeKey,
    type AccountChainState,
    type ChainScope,
    type ChainId,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    logger,
    migrationId,
    reportMigrationOutcome,
    type MigrationId,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { chainAccountOf } from '../credentials'
import { getAllAccountChainStateRows } from '../db'
import type { RecordedAuthorities, WalletAccount } from '../models'
import {
    isEqualChainData,
    useAccountChainStateStore,
    type AccountChainStateSlice,
} from './accountChainState'
import { useAccountsStore } from './store'

const SETTLE_AUTHORITIES_MIGRATION_ID: MigrationId = migrationId(
    'accounts-store/settle-authorities',
)

const reportSettleAuthoritiesFailed = (): void =>
    reportMigrationOutcome({
        mechanism: 'persisted-store',
        migrationId: SETTLE_AUTHORITIES_MIGRATION_ID,
        operation: 'run',
        outcome: 'failed',
        reason: 'write-failed',
    })

type Built = Record<string, Record<string, AccountChainState>>

const put = (
    built: Built,
    scope: ChainScope,
    address: string,
    state: AccountChainState,
): void => {
    ;(built[toScopeKey(scope)] ??= {})[address] = state
}

const chainHolding = (
    accounts: readonly WalletAccount[],
    address: string,
): Optional<ChainId> =>
    CHAIN_IDS.find(
        chainId =>
            accountsChainAdapters.has(chainId) &&
            accounts.some(
                account =>
                    chainAccountOf(account, chainId)?.address === address,
            ),
    )

const heldAddresses = (accounts: readonly WalletAccount[]): Set<string> => {
    const held = new Set<string>()
    for (const account of accounts) {
        for (const entry of Object.values(account.chains)) {
            if (entry?.address) held.add(entry.address)
        }
    }
    return held
}

/**
 * Fills the chain-state slice from the `account_chain_state` rows, then from the
 * authorities the accounts store persisted for scopes with no row. Entries
 * already held win: an in-session write is newer than the read. A recorded
 * authority is dropped only once a row carries that scope's observed state or
 * no account holds the address, so a restart without a sync keeps it. Never
 * throws.
 */
export async function hydrateAccountChainStates({
    db = getDatabase(),
}: { db?: Database } = {}): Promise<void> {
    try {
        const built: Built = {}

        for (const row of await getAllAccountChainStateRows({ db })) {
            let scope: ChainScope
            try {
                scope = parseScopeKey(row.network)
            } catch (error) {
                if (!(error instanceof InvalidScopeKeyError)) throw error
                logger.warn(
                    'Skipping a chain-state row with an unknown network',
                    {
                        network: row.network,
                    },
                )
                continue
            }
            put(built, scope, row.accountAddress, row.chainData)
        }

        const accountsState = useAccountsStore.getState()
        // Before the accounts store rehydrates its list is empty, which would
        // read as every recorded account being gone.
        const held = useAccountsStore.persist.hasHydrated()
            ? heldAddresses(accountsState.accounts)
            : undefined

        // An unscoped authority settles on the selected network of the chain
        // its address is held on; until an account holds it, it stays unscoped.
        // Copied one level down: the entries added below must not reach the store.
        const recorded: RecordedAuthorities = Object.fromEntries(
            Object.entries(accountsState.authorities).map(([key, entries]) => [
                key,
                { ...entries },
            ]),
        )
        const unplaced: Record<string, string> = {}
        for (const [address, authorityAddress] of Object.entries(
            accountsState.unscopedAuthorities,
        )) {
            const chainId = chainHolding(accountsState.accounts, address)
            if (!chainId) {
                if (!held) unplaced[address] = authorityAddress
                continue
            }
            const key = toScopeKey(getSelectedScope(chainId))
            if (recorded[key]?.[address]) continue
            ;(recorded[key] ??= {})[address] = authorityAddress
        }
        const settled: RecordedAuthorities = {}
        for (const [key, entries] of Object.entries(recorded) as [
            ChainScopeKey,
            Record<string, string>,
        ][]) {
            let scope: Optional<ChainScope>
            try {
                scope = parseScopeKey(key)
            } catch (error) {
                if (!(error instanceof InvalidScopeKeyError)) throw error
            }
            for (const [address, authorityAddress] of Object.entries(entries)) {
                // A row is observed state, so it supersedes the record.
                if (built[key]?.[address]) continue
                if (held && !held.has(address)) continue
                ;(settled[key] ??= {})[address] = authorityAddress
                if (!scope || !accountsChainAdapters.has(scope.chainId))
                    continue
                put(
                    built,
                    scope,
                    address,
                    accountsChainAdapters
                        .get(scope.chainId)
                        .toChainState({ authorityAddress }),
                )
            }
        }

        useAccountChainStateStore
            .getState()
            .fillAccountChainStates(built as AccountChainStateSlice)
        // Every set() makes persist write the whole store, so a boot with nothing
        // to settle would otherwise rewrite it, and report a broken disk, each launch.
        if (
            isEqualChainData(accountsState.authorities, settled) &&
            isEqualChainData(accountsState.unscopedAuthorities, unplaced)
        )
            return
        try {
            accountsState.settleAuthorities(settled, unplaced)
        } catch (error) {
            // The settle isn't on disk and the next launch redoes it, but without
            // this event the failed write is invisible to the outcome stream.
            reportSettleAuthoritiesFailed()
            throw error
        }
    } catch (error) {
        logger.warn('Account chain-state hydration failed', { error })
    }
}
