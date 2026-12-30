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

import { eq, and, inArray, notLike, sql } from 'drizzle-orm'
import { Decimal } from 'decimal.js'
import {
    toScopeKey,
    type AccountChainState,
    type ChainScope,
    type ChainScopeKey,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    forEachWriteChunk,
    getDatabase,
    type Database,
} from '@perawallet/wallet-core-database'
import type { Optional } from '@perawallet/wallet-core-shared'
import { AccountChainStateSchema } from './schema'

export type AccountChainStateRow = {
    accountAddress: string
    /** Base units of the chain's native asset. */
    nativeBalance: Decimal
    chainData: AccountChainState
}

/** `network` is the raw scope key; decode it with `parseScopeKey`. */
export type StoredAccountChainStateRow = AccountChainStateRow & {
    network: ChainScopeKey
    /** False for a row holding only a recorded authority. */
    isSynced: boolean
}

/** What is known of an account before a sync has read it. */
export type RecordedChainState = {
    accountAddress: string
    scope: ChainScope
    chainData: AccountChainState
}

type UpsertAccountChainStateParams = {
    db?: Database
    accountAddress: string
    scope: ChainScope
    /** Base units of the chain's native asset. */
    nativeBalance: Decimal
    chainData: AccountChainState
}

export async function upsertAccountChainState({
    db = getDatabase(),
    accountAddress,
    scope,
    nativeBalance,
    chainData,
}: UpsertAccountChainStateParams): Promise<void> {
    const scopeKey = toScopeKey(scope)
    const now = Date.now()

    await db
        .insert(AccountChainStateSchema)
        .values({
            accountAddress,
            scope: scopeKey,
            nativeBalance,
            chainData,
            updatedAt: now,
            isSynced: true,
        })
        .onConflictDoUpdate({
            target: [
                AccountChainStateSchema.accountAddress,
                AccountChainStateSchema.scope,
            ],
            set: { nativeBalance, chainData, updatedAt: now, isSynced: true },
        })
        .run()
}

type InsertRecordedChainStatesParams = {
    db?: Database
    states: readonly RecordedChainState[]
    /** Whether a newer record replaces an older one. A synced row is never replaced. */
    shouldReplaceRecorded: boolean
}

export async function insertRecordedChainStates({
    db = getDatabase(),
    states,
    shouldReplaceRecorded,
}: InsertRecordedChainStatesParams): Promise<void> {
    const target = [
        AccountChainStateSchema.accountAddress,
        AccountChainStateSchema.scope,
    ]
    await forEachWriteChunk(states, async chunk => {
        const now = Date.now()
        const insert = db.insert(AccountChainStateSchema).values(
            chunk.map(({ accountAddress, scope, chainData }) => ({
                accountAddress,
                scope: toScopeKey(scope),
                // A placeholder: no read of a balance sees an unsynced row.
                nativeBalance: new Decimal(0),
                chainData,
                updatedAt: now,
                isSynced: false,
            })),
        )
        await (
            shouldReplaceRecorded
                ? insert.onConflictDoUpdate({
                      target,
                      set: {
                          chainData: sql`excluded.chain_data`,
                          updatedAt: now,
                      },
                      setWhere: eq(AccountChainStateSchema.isSynced, false),
                  })
                : insert.onConflictDoNothing({ target })
        ).run()
    })
}

type DeleteRecordedChainStatesParams = {
    db?: Database
    accountAddresses: readonly string[]
}

/** Deletes these accounts' recorded rows on every network; synced rows stay. */
export async function deleteRecordedChainStates({
    db = getDatabase(),
    accountAddresses,
}: DeleteRecordedChainStatesParams): Promise<void> {
    await forEachWriteChunk(accountAddresses, async chunk => {
        await db
            .delete(AccountChainStateSchema)
            .where(
                and(
                    inArray(AccountChainStateSchema.accountAddress, chunk),
                    eq(AccountChainStateSchema.isSynced, false),
                ),
            )
            .run()
    })
}

type GetAccountChainStateParams = {
    db?: Database
    accountAddress: string
    scope: ChainScope
}

/** The synced row only: a recorded authority is not an observed account. */
export async function getAccountChainStateRow({
    db = getDatabase(),
    accountAddress,
    scope,
}: GetAccountChainStateParams): Promise<Optional<AccountChainStateRow>> {
    const scopeKey = toScopeKey(scope)
    const rows = await db
        .select({
            accountAddress: AccountChainStateSchema.accountAddress,
            nativeBalance: AccountChainStateSchema.nativeBalance,
            chainData: AccountChainStateSchema.chainData,
        })
        .from(AccountChainStateSchema)
        .where(
            and(
                eq(AccountChainStateSchema.accountAddress, accountAddress),
                eq(AccountChainStateSchema.scope, scopeKey),
                eq(AccountChainStateSchema.isSynced, true),
            ),
        )
        .all()

    return rows[0]
}

/** Every row on every scope, recorded ones included. */
export async function getAllAccountChainStateRows({
    db = getDatabase(),
}: { db?: Database } = {}): Promise<StoredAccountChainStateRow[]> {
    return db
        .select({
            accountAddress: AccountChainStateSchema.accountAddress,
            network: AccountChainStateSchema.scope,
            nativeBalance: AccountChainStateSchema.nativeBalance,
            chainData: AccountChainStateSchema.chainData,
            isSynced: AccountChainStateSchema.isSynced,
        })
        .from(AccountChainStateSchema)
        .all()
}

type DeleteAccountChainStateParams = {
    db?: Database
    accountAddress: string
    /** Chains another account still holds the address on; their rows stay. */
    heldChainIds?: readonly ChainId[]
}

/** Deletes every chain-state row for an account, across all networks. */
export async function deleteAccountChainState({
    db = getDatabase(),
    accountAddress,
    heldChainIds = [],
}: DeleteAccountChainStateParams): Promise<void> {
    await db
        .delete(AccountChainStateSchema)
        .where(
            and(
                eq(AccountChainStateSchema.accountAddress, accountAddress),
                ...heldChainIds.map(chainId =>
                    notLike(AccountChainStateSchema.scope, `${chainId}/%`),
                ),
            ),
        )
        .run()
}
