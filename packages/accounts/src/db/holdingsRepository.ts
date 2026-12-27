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
    eq,
    and,
    inArray,
    notInArray,
    ne,
    not,
    or,
    isNull,
    sql,
    notLike,
} from 'drizzle-orm'
import { unionAll } from 'drizzle-orm/sqlite-core'
import { Decimal } from 'decimal.js'
import {
    toScopeKey,
    type ChainHoldingNative,
    type ChainScope,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import {
    forEachWriteChunk,
    getDatabase,
    openDatabaseSession,
    type Database,
} from '@perawallet/wallet-core-database'
import { AssetsPeraSchema, PeraAssetType } from '@perawallet/wallet-core-assets'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { describeHolding } from '../chain-adapter'
import type { HoldingRestriction } from '../models'
import { isEqualChainData } from '../store/accountChainState'
import { countedHoldingSql, hiddenHoldingSql } from './holdingVisibility'
import { AccountAddedTokensSchema, AccountAssetHoldingsSchema } from './schema'

export type HoldingRow = {
    assetId: string
    amount: Decimal
    native: Nullable<ChainHoldingNative>
}

type UpsertHoldingInput = {
    assetId: string
    amount: Decimal
    native?: ChainHoldingNative
}

type UpsertAccountHoldingsParams = {
    db?: Database
    accountAddress: string
    holdings: UpsertHoldingInput[]
    scope: ChainScope
    /** True for a stored holding to keep even though `holdings` omits it. */
    retain?: (assetId: string) => boolean
}

/**
 * Writes only the delta, returning whether anything changed so the sync service
 * can skip downstream work. Diffing (rather than delete-all + per-row insert)
 * means an unchanged account does zero writes — that loop cost thousands of
 * serialized round-trips through the single SQLite connection every tick.
 */
export async function refreshAccountHoldings({
    db = getDatabase(),
    accountAddress,
    holdings: readHoldings,
    scope,
    retain,
}: UpsertAccountHoldingsParams): Promise<boolean> {
    const session = openDatabaseSession()
    const scopeKey = toScopeKey(scope)
    const now = Date.now()

    const sameToken = and(
        eq(
            AccountAddedTokensSchema.accountAddress,
            AccountAssetHoldingsSchema.accountAddress,
        ),
        eq(AccountAddedTokensSchema.scope, AccountAssetHoldingsSchema.scope),
        eq(
            AccountAddedTokensSchema.assetId,
            AccountAssetHoldingsSchema.assetId,
        ),
    )
    // One query, not two: an extra round trip here delays the write, and the
    // send screen's MAX reads a query the sync tick never refreshes. The
    // second half is an added token with no holding row, so it still gets one.
    // Either half may be missing, so both columns read as nullable.
    const tokenRow = {
        amount: sql<
            Nullable<Decimal>
        >`${AccountAssetHoldingsSchema.amount}`.mapWith(
            AccountAssetHoldingsSchema.amount,
        ),
        native: AccountAssetHoldingsSchema.native,
        addedAt: sql<Nullable<number>>`${AccountAddedTokensSchema.addedAt}`,
    }
    const rows = await unionAll(
        db
            .select({
                assetId: AccountAssetHoldingsSchema.assetId,
                ...tokenRow,
            })
            .from(AccountAssetHoldingsSchema)
            .leftJoin(AccountAddedTokensSchema, sameToken)
            .where(
                and(
                    eq(
                        AccountAssetHoldingsSchema.accountAddress,
                        accountAddress,
                    ),
                    eq(AccountAssetHoldingsSchema.scope, scopeKey),
                ),
            ),
        db
            .select({ assetId: AccountAddedTokensSchema.assetId, ...tokenRow })
            .from(AccountAddedTokensSchema)
            .leftJoin(AccountAssetHoldingsSchema, sameToken)
            .where(
                and(
                    eq(AccountAddedTokensSchema.accountAddress, accountAddress),
                    eq(AccountAddedTokensSchema.scope, scopeKey),
                    isNull(AccountAssetHoldingsSchema.assetId),
                ),
            ),
    ).all()

    // An added token the chain left out holds nothing, but stays at zero.
    // Read with the holdings, so a token added or removed while the chain
    // read was in flight is judged by the table as it is now.
    const readIds = new Set(readHoldings.map(h => h.assetId))
    const holdings: UpsertHoldingInput[] = [
        ...readHoldings,
        ...rows
            .filter(r => r.addedAt !== null && !readIds.has(r.assetId))
            .map(r => ({ assetId: r.assetId, amount: new Decimal(0) })),
    ]

    const existing = new Map(
        rows.flatMap(r =>
            r.amount === null
                ? []
                : [
                      [
                          r.assetId,
                          { amount: r.amount, native: r.native },
                      ] as const,
                  ],
        ),
    )
    const incomingIds = new Set(holdings.map(h => h.assetId))

    // Compare canonical string forms — robust whether the incoming amount is a
    // Decimal (production) or another numeric type (some tests), and the DB
    // value always round-trips through Decimal#toString.
    const changed = holdings.filter(h => {
        const prev = existing.get(h.assetId)
        return (
            prev === undefined ||
            prev.amount.toString() !== String(h.amount) ||
            !isEqualChainData(prev.native, h.native ?? null)
        )
    })
    const removed = [...existing.keys()].filter(
        id => !incomingIds.has(id) && !retain?.(id),
    )

    if (changed.length === 0 && removed.length === 0) return false

    session.assertOpen()

    if (removed.length > 0) {
        await forEachWriteChunk(removed, async chunk => {
            await db
                .delete(AccountAssetHoldingsSchema)
                .where(
                    and(
                        eq(
                            AccountAssetHoldingsSchema.accountAddress,
                            accountAddress,
                        ),
                        eq(AccountAssetHoldingsSchema.scope, scopeKey),
                        inArray(AccountAssetHoldingsSchema.assetId, chunk),
                    ),
                )
                .run()
        })
    }

    session.assertOpen()
    if (changed.length > 0) {
        const rows = changed.map(h => ({
            accountAddress,
            assetId: h.assetId,
            scope: scopeKey,
            amount: h.amount,
            native: h.native ?? null,
            updatedAt: now,
        }))
        await forEachWriteChunk(rows, async chunk => {
            await db
                .insert(AccountAssetHoldingsSchema)
                .values(chunk)
                .onConflictDoUpdate({
                    target: [
                        AccountAssetHoldingsSchema.accountAddress,
                        AccountAssetHoldingsSchema.assetId,
                        AccountAssetHoldingsSchema.scope,
                    ],
                    set: {
                        amount: sql`excluded.amount`,
                        native: sql`excluded.native`,
                        updatedAt: sql`excluded.updated_at`,
                    },
                })
                .run()
        })
    }

    return true
}

type InsertAssetHoldingParams = {
    db?: Database
    accountAddress: string
    assetId: string
    scope: ChainScope
    /** In base units; an opt-in starts at zero. */
    amount?: Decimal
    native?: ChainHoldingNative
}

export async function insertAssetHolding({
    db = getDatabase(),
    accountAddress,
    assetId,
    scope,
    amount,
    native,
}: InsertAssetHoldingParams): Promise<void> {
    const scopeKey = toScopeKey(scope)
    await db
        .insert(AccountAssetHoldingsSchema)
        .values({
            accountAddress,
            assetId,
            scope: scopeKey,
            amount: amount ?? new Decimal(0),
            native: native ?? null,
            updatedAt: Date.now(),
        })
        .onConflictDoNothing()
        .run()
}

type AddToAssetHoldingParams = {
    db?: Database
    accountAddress: string
    assetId: string
    scope: ChainScope
    /** Amount to credit, in base units. */
    amount: Decimal
}

/**
 * Surfaces the expected post-transaction balance before the chain reflects it.
 * Can't stick around wrong: the next sync's full diff replaces the row with
 * chain truth. The read-modify-write is safe on the single serialized
 * connection.
 */
export async function addToAssetHolding({
    db = getDatabase(),
    accountAddress,
    assetId,
    scope,
    amount,
}: AddToAssetHoldingParams): Promise<void> {
    const scopeKey = toScopeKey(scope)
    const conditions = and(
        eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
        eq(AccountAssetHoldingsSchema.scope, scopeKey),
        eq(AccountAssetHoldingsSchema.assetId, assetId),
    )

    const existing = await db
        .select({ amount: AccountAssetHoldingsSchema.amount })
        .from(AccountAssetHoldingsSchema)
        .where(conditions)
        .all()

    const prior = existing[0]?.amount
    if (prior === undefined) {
        await insertAssetHolding({
            db,
            accountAddress,
            assetId,
            scope,
            amount,
        })
        return
    }

    await db
        .update(AccountAssetHoldingsSchema)
        .set({ amount: prior.plus(amount), updatedAt: Date.now() })
        .where(conditions)
        .run()
}

export type AccountHoldingsFilters = {
    /** When true, rows with amount === 0 are excluded. */
    hideZeroBalance?: boolean
    /**
     * With `hideZeroBalance`, still keeps each source chain's native holding, so
     * a network always lists its native asset. Read by the multi-source holdings
     * query only.
     */
    keepZeroNative?: boolean
    /** When true, NFTs (collectible asset type) are excluded entirely. */
    hideNfts?: boolean
    /** When true, NFTs the account holds none of are excluded. */
    hideZeroBalanceNfts?: boolean
    /** Asset types to exclude regardless of holding amount. */
    excludeAssetTypes?: string[]
    /**
     * When true, only approved rows stay (see `approvedHoldingSql`). The list
     * read keeps a suspicious token its address kept; the single-account read,
     * which feeds totals, never counts a suspicious one.
     */
    hideUnapproved?: boolean
    /** Leaves out holdings the user hid, whatever the other filters keep. */
    excludeHidden?: boolean
    /** Only the holdings `hideUnapproved` drops that the user hasn't hidden and whose metadata has synced: the token inbox. Read by the multi-source holdings query only. */
    onlyUnapproved?: boolean
    /** Only these assets, for a reader that would drop every other row. Read by the holdings queries only. */
    assetIds?: string[]
}

type GetAccountHoldingsParams = {
    db?: Database
    accountAddress: string
    scope: ChainScope
} & Omit<
    AccountHoldingsFilters,
    'onlyUnapproved' | 'keepZeroNative' | 'assetIds'
>

export async function getAccountHoldings({
    db = getDatabase(),
    accountAddress,
    scope,
    hideZeroBalance,
    hideNfts,
    hideZeroBalanceNfts,
    excludeAssetTypes,
    hideUnapproved,
    excludeHidden,
}: GetAccountHoldingsParams): Promise<HoldingRow[]> {
    const scopeKey = toScopeKey(scope)
    const needsAssetJoin =
        hideNfts === true ||
        hideZeroBalanceNfts === true ||
        hideUnapproved === true ||
        !!excludeAssetTypes?.length

    const baseConditions = [
        eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
        eq(AccountAssetHoldingsSchema.scope, scopeKey),
    ]

    if (hideZeroBalance) {
        // Decimal columns are stored as TEXT and normalized via Decimal#toString,
        // so a zero amount is always the literal "0".
        baseConditions.push(
            ne(AccountAssetHoldingsSchema.amount, new Decimal(0)),
        )
    }

    if (excludeHidden) {
        baseConditions.push(
            not(hiddenHoldingSql([{ address: accountAddress, scope }])),
        )
    }

    if (!needsAssetJoin) {
        const rows = await db
            .select({
                assetId: AccountAssetHoldingsSchema.assetId,
                amount: AccountAssetHoldingsSchema.amount,
                native: AccountAssetHoldingsSchema.native,
            })
            .from(AccountAssetHoldingsSchema)
            .where(and(...baseConditions))
            .all()

        return rows.map(r => ({
            assetId: r.assetId,
            amount: r.amount,
            native: r.native,
        }))
    }

    const joinConditions = [...baseConditions]

    if (hideNfts) {
        // Exclude any holding whose asset type is collectible. Unknown
        // (NULL) asset types are kept since we can't yet classify them.
        joinConditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                ne(AssetsPeraSchema.assetType, PeraAssetType.collectible),
            )!,
        )
    } else if (hideZeroBalanceNfts) {
        // Keep all non-NFT holdings, plus NFT holdings with a non-zero balance.
        joinConditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                ne(AssetsPeraSchema.assetType, PeraAssetType.collectible),
                ne(AccountAssetHoldingsSchema.amount, new Decimal(0)),
            )!,
        )
    }

    if (excludeAssetTypes?.length) {
        joinConditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                notInArray(AssetsPeraSchema.assetType, excludeAssetTypes),
            )!,
        )
    }

    if (hideUnapproved) {
        joinConditions.push(
            countedHoldingSql([{ address: accountAddress, scope }]),
        )
    }

    const rows = await db
        .select({
            assetId: AccountAssetHoldingsSchema.assetId,
            amount: AccountAssetHoldingsSchema.amount,
            native: AccountAssetHoldingsSchema.native,
        })
        .from(AccountAssetHoldingsSchema)
        .leftJoin(
            AssetsPeraSchema,
            and(
                eq(
                    AccountAssetHoldingsSchema.assetId,
                    AssetsPeraSchema.assetId,
                ),
                eq(AccountAssetHoldingsSchema.scope, AssetsPeraSchema.scope),
            ),
        )
        .where(and(...joinConditions))
        .all()

    return rows.map(r => ({
        assetId: r.assetId,
        amount: r.amount,
        native: r.native,
    }))
}

type GetHoldingRestrictionParams = {
    db?: Database
    accountAddress: string
    assetId: string
    scope: ChainScope
}

/**
 * The restriction the chain places on this account's holding of `assetId`.
 * A restricted holding can neither send nor receive, so send and swap both
 * gate on this before building.
 *
 * Reads the same SQLite row the balance queries do — no request — and hits the
 * (account_address, asset_id, network) primary key, so it's a point lookup
 * rather than a scan of every holding the account has. An account that doesn't
 * hold the asset has no row, and nothing restricting it.
 */
export async function getHoldingRestriction({
    db = getDatabase(),
    accountAddress,
    assetId,
    scope,
}: GetHoldingRestrictionParams): Promise<Nullable<HoldingRestriction>> {
    const scopeKey = toScopeKey(scope)
    const rows = await db
        .select({ native: AccountAssetHoldingsSchema.native })
        .from(AccountAssetHoldingsSchema)
        .where(
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
                eq(AccountAssetHoldingsSchema.scope, scopeKey),
                eq(AccountAssetHoldingsSchema.assetId, assetId),
            ),
        )
        .all()

    return describeHolding(scope.chainId, rows[0]?.native ?? null).restriction
}

type DeleteAssetHoldingsParams = {
    db?: Database
    accountAddress: string
    assetIds: string[]
    scope: ChainScope
}

export async function deleteAssetHoldings({
    db = getDatabase(),
    accountAddress,
    assetIds,
    scope,
}: DeleteAssetHoldingsParams): Promise<void> {
    const scopeKey = toScopeKey(scope)
    if (assetIds.length === 0) return

    await db
        .delete(AccountAssetHoldingsSchema)
        .where(
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
                eq(AccountAssetHoldingsSchema.scope, scopeKey),
                inArray(AccountAssetHoldingsSchema.assetId, assetIds),
            ),
        )
        .run()
}

type GetAllHeldAssetIdsForNetworkParams = {
    db?: Database
    scope: ChainScope
}

export async function getAllHeldAssetIdsForNetwork({
    db = getDatabase(),
    scope,
}: GetAllHeldAssetIdsForNetworkParams): Promise<string[]> {
    const scopeKey = toScopeKey(scope)
    const rows = await db
        .selectDistinct({
            assetId: AccountAssetHoldingsSchema.assetId,
        })
        .from(AccountAssetHoldingsSchema)
        .where(eq(AccountAssetHoldingsSchema.scope, scopeKey))
        // Stable order matters: the price syncer slices this list into fixed
        // batches, so an unspecified DISTINCT order re-shuffles batch
        // membership between sync ticks.
        .orderBy(AccountAssetHoldingsSchema.assetId)
        .all()

    return rows.map(r => r.assetId)
}

type GetAssetHolderAddressesParams = {
    db?: Database
    assetId: string
    scope: ChainScope
}

/**
 * Addresses of the user's accounts with a holding row for `assetId` on
 * `network` — owners (non-zero amount) first, then zero-balance rows, and by
 * address within each group so repeated lookups agree on the same account.
 */
export async function getAssetHolderAddresses({
    db = getDatabase(),
    assetId,
    scope,
}: GetAssetHolderAddressesParams): Promise<string[]> {
    const scopeKey = toScopeKey(scope)
    const rows = await db
        .select({
            accountAddress: AccountAssetHoldingsSchema.accountAddress,
            amount: AccountAssetHoldingsSchema.amount,
        })
        .from(AccountAssetHoldingsSchema)
        .where(
            and(
                eq(AccountAssetHoldingsSchema.assetId, assetId),
                eq(AccountAssetHoldingsSchema.scope, scopeKey),
            ),
        )
        .orderBy(AccountAssetHoldingsSchema.accountAddress)
        .all()

    const owned: string[] = []
    const zeroBalance: string[] = []
    for (const row of rows) {
        if (row.amount.greaterThan(0)) {
            owned.push(row.accountAddress)
        } else {
            zeroBalance.push(row.accountAddress)
        }
    }

    return [...owned, ...zeroBalance]
}

export type HeldAssetRef = {
    assetId: string
    network: string
}

type GetHeldAssetIdsByAccountParams = {
    db?: Database
    accountAddress: string
}

/** All (assetId, network) pairs the account has a holding row for, across every network. */
export async function getHeldAssetIdsByAccount({
    db = getDatabase(),
    accountAddress,
}: GetHeldAssetIdsByAccountParams): Promise<HeldAssetRef[]> {
    const rows = await db
        .selectDistinct({
            assetId: AccountAssetHoldingsSchema.assetId,
            network: AccountAssetHoldingsSchema.scope,
        })
        .from(AccountAssetHoldingsSchema)
        .where(eq(AccountAssetHoldingsSchema.accountAddress, accountAddress))
        .all()

    return rows.map(r => ({
        assetId: r.assetId,
        network: r.network,
    }))
}

type DeleteAllAssetHoldingsForAccountParams = {
    db?: Database
    accountAddress: string
    /** Chains another account still holds the address on; their rows stay. */
    heldChainIds?: readonly ChainId[]
}

/** Deletes every holdings row for an account, across all networks. */
export async function deleteAllAssetHoldingsForAccount({
    db = getDatabase(),
    accountAddress,
    heldChainIds = [],
}: DeleteAllAssetHoldingsForAccountParams): Promise<void> {
    await db
        .delete(AccountAssetHoldingsSchema)
        .where(
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
                ...heldChainIds.map(chainId =>
                    notLike(AccountAssetHoldingsSchema.scope, `${chainId}/%`),
                ),
            ),
        )
        .run()
}
