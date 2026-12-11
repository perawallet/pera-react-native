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

import type { Maybe, MigrationCounts } from '@perawallet/wallet-core-shared'
import type { AccountsState, PreservedAccountRecord } from '../models'

/**
 * True when a preserved record names `value`. The record is searched as text,
 * never parsed: it is what could not be decoded. The quotes keep `key-1` from
 * matching inside `key-10`.
 */
export const isNamedByPreservedRecord = (
    value: string,
    records: readonly PreservedAccountRecord[],
): boolean => records.some(({ raw }) => raw.includes(JSON.stringify(value)))

/** The ids of held accounts a migration downgraded, in `accounts` order. */
export const accountIdsNeedingAttention = ({
    accounts,
    preservedRecords,
}: Pick<AccountsState, 'accounts' | 'preservedRecords'>): string[] => {
    const downgraded = new Set(
        preservedRecords.flatMap(record =>
            record.reason === 'downgraded' && record.accountId !== undefined
                ? [record.accountId]
                : [],
        ),
    )
    return accounts.flatMap(account =>
        downgraded.has(account.id) ? [account.id] : [],
    )
}

/**
 * The run event's counts. `downgraded` and `failed` only count records this
 * run preserved, so one kept by an earlier version isn't reported again.
 */
export const countAccountsMigration = (
    persistedState: unknown,
    migrated: Partial<Pick<AccountsState, 'preservedRecords'>>,
    fromVersion: number,
): Partial<MigrationCounts> => {
    const accounts = (persistedState as Maybe<{ accounts?: unknown }>)?.accounts
    const thisRun = (migrated.preservedRecords ?? []).filter(
        record => record.storedVersion === fromVersion,
    )
    return {
        seen: Array.isArray(accounts) ? accounts.length : 0,
        downgraded: thisRun.filter(record => record.reason === 'downgraded')
            .length,
        failed: thisRun.filter(record => record.reason === 'undecodable')
            .length,
    }
}
