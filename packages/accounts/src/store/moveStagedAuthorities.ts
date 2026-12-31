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
    toScopeKey,
    type ChainId,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import type { Database } from '@perawallet/wallet-core-database'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    migrationId,
    reportMigrationOutcome,
    type MigrationId,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { accountsChainAdapters } from '../chain-adapter'
import { chainAccountOf } from '../credentials'
import { insertRecordedChainStates } from '../db'
import type {
    RecordedAuthorities,
    StagedAuthorities,
    WalletAccount,
} from '../models'
import { isEqualChainData } from './accountChainState'
import {
    fillRecordedStates,
    recordableScopeOf,
    recordedStatesOf,
} from './recordAuthority'
import { isAccountsStoreTrustedForDeletion, useAccountsStore } from './store'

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

export const heldAddresses = (
    accounts: readonly WalletAccount[],
): Set<string> => {
    const held = new Set<string>()
    for (const account of accounts) {
        for (const entry of Object.values(account.chains)) {
            if (entry?.address) held.add(entry.address)
        }
    }
    return held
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

/**
 * Gives each unscoped entry the selected network of the chain its address is
 * held on, a scoped entry winning, and drops the entries no account holds.
 * Without `held` nothing is dropped.
 */
const placeStaged = (
    { scoped, unscoped }: StagedAuthorities,
    accounts: readonly WalletAccount[],
    held: Optional<ReadonlySet<string>>,
): StagedAuthorities => {
    const isUnheld = (address: string): boolean =>
        held !== undefined && !held.has(address)
    const placed: RecordedAuthorities = {}
    for (const key of Object.keys(scoped) as ChainScopeKey[]) {
        for (const [address, authority] of Object.entries(scoped[key] ?? {})) {
            if (isUnheld(address)) continue
            ;(placed[key] ??= {})[address] = authority
        }
    }
    const unplaced: Record<string, string> = {}
    for (const [address, authority] of Object.entries(unscoped)) {
        if (isUnheld(address)) continue
        const chainId = chainHolding(accounts, address)
        if (!chainId) {
            unplaced[address] = authority
            continue
        }
        const key = toScopeKey(getSelectedScope(chainId))
        const slice = (placed[key] ??= {})
        slice[address] ??= authority
    }
    return { scoped: placed, unscoped: unplaced }
}

/** What this build can't write a row for; `undefined` when that is nothing. */
const unmovedOf = ({
    scoped,
    unscoped,
}: StagedAuthorities): Optional<StagedAuthorities> => {
    const unreadable: RecordedAuthorities = Object.fromEntries(
        (Object.keys(scoped) as ChainScopeKey[])
            .filter(key => !recordableScopeOf(key))
            .map(key => [key, scoped[key]]),
    )
    return Object.keys(unreadable).length > 0 ||
        Object.keys(unscoped).length > 0
        ? { scoped: unreadable, unscoped }
        : undefined
}

// A write saves the whole store, over what another extension page may have
// just changed, so an unchanged value isn't written.
const saveStaged = (next: Optional<StagedAuthorities>): void => {
    const held = useAccountsStore.getState().stagedAuthorities
    if (isEqualChainData(held, next)) return
    useAccountsStore.setState({ stagedAuthorities: next })
}

/**
 * Moves the authorities the accounts store staged into `account_chain_state`.
 * The field is cleared only once the rows are in, so a crash or a failed write
 * leaves it for the next launch.
 */
export async function moveStagedAuthorities({
    db,
}: {
    db: Database
}): Promise<void> {
    const { accounts, stagedAuthorities } = useAccountsStore.getState()
    if (!stagedAuthorities) return
    try {
        const placed = placeStaged(
            stagedAuthorities,
            accounts,
            isAccountsStoreTrustedForDeletion()
                ? heldAddresses(accounts)
                : undefined,
        )
        const states = recordedStatesOf(placed.scoped)
        fillRecordedStates(states)
        // Saved before the insert: were the app to die between them and the
        // network change, an unscoped entry would be filed a second time.
        saveStaged(placed)
        await insertRecordedChainStates({
            db,
            states,
            shouldReplaceRecorded: false,
        })
        saveStaged(unmovedOf(placed))
    } catch (error) {
        reportSettleAuthoritiesFailed()
        throw error
    }
}
