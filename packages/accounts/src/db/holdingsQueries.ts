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
    isNotNull,
    isNull,
    like,
    sql,
    type SQL,
} from 'drizzle-orm'
import type { SelectedFields } from 'drizzle-orm/sqlite-core'
import { Decimal } from 'decimal.js'
import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import {
    AssetsNodeSchema,
    AssetsPeraSchema,
    AssetPricesSchema,
    PeraAssetType,
    findNativeAsset,
    isNativeAssetId,
    nativeAssetFor,
    peraAssetFromJoinRow,
    peraAssetJoinColumns,
    type PeraAsset,
    type PeraAssetJoinRow,
    type AssetSortMode,
} from '@perawallet/wallet-core-assets'
import {
    parseScopeKey,
    toScopeKey,
    type ChainHoldingNative,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { AccountAssetHoldingsSchema } from './schema'
import { holdingJoin } from './holdingJoin'
import { approvedHoldingSql, hiddenHoldingSql } from './holdingVisibility'
import type { AccountHoldingsFilters } from './holdingsRepository'

export type AccountHoldingsPageRow = {
    assetId: string
    /** Amount in base units. */
    amount: Decimal
    /** The chain's own data about the holding; read only through the adapter. */
    native: Nullable<ChainHoldingNative>
    /** Joined asset metadata, or null until the asset metadata syncs. */
    asset: Nullable<PeraAsset>
    /** Joined USD price, or null until the price syncs. */
    usdPrice: Nullable<Decimal>
    isFavorited: boolean
    /** The user hid it; the list and totals leave it out. */
    isHidden: boolean
}

/** One address on one scope: an account's holdings there. */
export type AccountHoldingSource = { address: string; scope: ChainScope }

type HoldingsReadParams = {
    db?: Database
    /** Sort order applied in SQL. Defaults to balanceDesc. */
    sortMode?: AssetSortMode
    /**
     * Case-insensitive substring match against name, unit name or asset id. A
     * chain's native asset also matches on its adapter's name and unit name,
     * since not every chain stores a metadata row for it.
     */
    search?: string
    /** Page size. Omit for an unbounded read (all matching holdings). */
    limit?: number
    /** Row offset for pagination. Ignored when `limit` is omitted. */
    offset?: number
} & AccountHoldingsFilters

export type GetAccountHoldingsPageParams = HoldingsReadParams & {
    accountAddress: string
    scope: ChainScope
}

export type GetAccountHoldingsLiteParams = HoldingsReadParams & {
    sources: readonly AccountHoldingSource[]
}

const isFromSources = (sources: readonly AccountHoldingSource[]) =>
    or(
        ...sources.map(({ address, scope }) =>
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, address),
                eq(AccountAssetHoldingsSchema.scope, toScopeKey(scope)),
            ),
        ),
    )!

// A chain may keep no metadata row for its native coin, and chains can share one
// native id, so the match pairs the scope with the id.
const nativeHoldingsMatching = (
    sources: readonly AccountHoldingSource[],
    term: string,
): SQL[] => {
    const needle = term.toLowerCase()
    return sources.flatMap(({ scope }) => {
        const native = findNativeAsset(scope.chainId)
        if (!native) return []
        const isMatch = [native.name, native.unitName].some(text =>
            text?.toLowerCase().includes(needle),
        )
        if (!isMatch) return []
        return and(
            eq(AccountAssetHoldingsSchema.scope, toScopeKey(scope)),
            eq(AccountAssetHoldingsSchema.assetId, native.assetId),
        )!
    })
}

// A native id is a placeholder ('native' on EVM chains), not something a user
// pastes, so it matches only in full: "nat" must not list every network's coin.
const assetIdMatching = (
    sources: readonly AccountHoldingSource[],
    term: string,
): SQL => {
    const isIdMatch = like(AccountAssetHoldingsSchema.assetId, `%${term}%`)
    const nativeIds = [
        ...new Set(
            sources.flatMap(
                ({ scope }) => findNativeAsset(scope.chainId)?.assetId ?? [],
            ),
        ),
    ]
    if (nativeIds.length === 0) return isIdMatch
    return and(
        isIdMatch,
        or(
            notInArray(AccountAssetHoldingsSchema.assetId, nativeIds),
            eq(AccountAssetHoldingsSchema.assetId, term),
        ),
    )!
}

/**
 * Sorting (favorites first, then value/name with unsynced NULLs last),
 * filtering, searching and windowing all happen in SQL, across every source in
 * one statement: the value sort is in USD, so rows from different scopes order
 * against each other. Returns raw columns; callers decide how much of each row
 * to materialize.
 */
async function queryHoldingRows<ExtraColumns extends SelectedFields>(
    {
        db = getDatabase(),
        sources,
        sortMode = 'balanceDesc',
        search,
        hideZeroBalance,
        keepZeroNative,
        hideNfts,
        hideZeroBalanceNfts,
        excludeAssetTypes,
        hideUnapproved,
        excludeHidden,
        onlyUnapproved,
        assetIds,
        limit,
        offset,
    }: GetAccountHoldingsLiteParams,
    extraColumns: ExtraColumns,
) {
    const conditions = [isFromSources(sources)]

    if (assetIds) {
        conditions.push(inArray(AccountAssetHoldingsSchema.assetId, assetIds))
    }
    if (hideZeroBalance) {
        const nativeAssetIds = keepZeroNative
            ? sources.flatMap(
                  ({ scope }) => findNativeAsset(scope.chainId)?.assetId ?? [],
              )
            : []
        const isNonZero = ne(AccountAssetHoldingsSchema.amount, new Decimal(0))
        conditions.push(
            nativeAssetIds.length > 0
                ? or(
                      isNonZero,
                      inArray(
                          AccountAssetHoldingsSchema.assetId,
                          nativeAssetIds,
                      ),
                  )!
                : isNonZero,
        )
    }
    if (hideNfts) {
        conditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                ne(AssetsPeraSchema.assetType, PeraAssetType.collectible),
            )!,
        )
    } else if (hideZeroBalanceNfts) {
        conditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                ne(AssetsPeraSchema.assetType, PeraAssetType.collectible),
                ne(AccountAssetHoldingsSchema.amount, new Decimal(0)),
            )!,
        )
    }
    if (excludeAssetTypes?.length) {
        conditions.push(
            or(
                isNull(AssetsPeraSchema.assetType),
                notInArray(AssetsPeraSchema.assetType, excludeAssetTypes),
            )!,
        )
    }
    if (hideUnapproved) {
        conditions.push(approvedHoldingSql(sources))
    }
    if (excludeHidden) {
        conditions.push(not(hiddenHoldingSql(sources)))
    }
    if (onlyUnapproved) {
        // Only a token whose metadata has synced: without its decimals the
        // inbox can't show the amount, and a row it couldn't list would
        // still count toward the inbox's badges.
        conditions.push(
            not(approvedHoldingSql(sources)),
            not(hiddenHoldingSql(sources)),
            isNotNull(AssetsNodeSchema.decimals),
            isNotNull(AssetsNodeSchema.totalSupply),
        )
    }
    const term = search?.trim()
    if (term) {
        conditions.push(
            or(
                like(AssetsNodeSchema.name, `%${term}%`),
                like(AssetsNodeSchema.unitName, `%${term}%`),
                assetIdMatching(sources, term),
                ...nativeHoldingsMatching(sources, term),
            )!,
        )
    }

    // Portable 10^decimals scaling (no `pow`): base-unit amount → display
    // units. NULL decimals (metadata not yet synced) propagates NULL so a
    // priced-but-unenriched row sorts with the unsynced rows instead of by a
    // base-units × price value 10^decimals too large.
    const valueExpr = sql`CAST(${AccountAssetHoldingsSchema.amount} AS REAL) / CAST('1e' || ${AssetsNodeSchema.decimals} AS REAL) * CAST(${AssetPricesSchema.usdPrice} AS REAL)`

    // Favorites first; then value/name with NULLs (unsynced rows) last; then a
    // stable assetId tiebreak.
    const orderBy = [sql`COALESCE(${AssetsPeraSchema.isFavorited}, 0) DESC`]
    switch (sortMode) {
        case 'balanceAsc': {
            orderBy.push(sql`(${valueExpr}) IS NULL`, sql`(${valueExpr}) ASC`)
            break
        }
        case 'alphabeticalAsc': {
            orderBy.push(
                sql`${AssetsNodeSchema.name} IS NULL`,
                sql`${AssetsNodeSchema.name} COLLATE NOCASE ASC`,
            )
            break
        }
        case 'alphabeticalDesc': {
            orderBy.push(
                sql`${AssetsNodeSchema.name} IS NULL`,
                sql`${AssetsNodeSchema.name} COLLATE NOCASE DESC`,
            )
            break
        }
        case 'balanceDesc':
        default: {
            orderBy.push(sql`(${valueExpr}) IS NULL`, sql`(${valueExpr}) DESC`)
        }
    }
    orderBy.push(sql`${AccountAssetHoldingsSchema.assetId} ASC`)

    let query = db
        .select({
            assetId: AccountAssetHoldingsSchema.assetId,
            address: AccountAssetHoldingsSchema.accountAddress,
            scope: AccountAssetHoldingsSchema.scope,
            amount: AccountAssetHoldingsSchema.amount,
            ...peraAssetJoinColumns(),
            isFavorited: AssetsPeraSchema.isFavorited,
            usdPrice: sql<Nullable<string>>`${AssetPricesSchema.usdPrice}`,
            ...extraColumns,
        })
        .from(AccountAssetHoldingsSchema)
        .leftJoin(AssetsNodeSchema, holdingJoin(AssetsNodeSchema))
        .leftJoin(AssetsPeraSchema, holdingJoin(AssetsPeraSchema))
        .leftJoin(AssetPricesSchema, holdingJoin(AssetPricesSchema))
        .where(and(...conditions))
        .orderBy(...orderBy)
        .$dynamic()

    if (limit !== undefined) {
        query = query.limit(limit).offset(offset ?? 0)
    }

    return query.all()
}

/**
 * Fully enriched — every row parses metadata into a `PeraAsset`. Use where the
 * whole result is consumed at once.
 */
export async function getAccountHoldingsPage({
    accountAddress,
    scope,
    ...params
}: GetAccountHoldingsPageParams): Promise<AccountHoldingsPageRow[]> {
    const sources = [{ address: accountAddress, scope }]
    const rows = await queryHoldingRows(
        { ...params, sources },
        {
            native: AccountAssetHoldingsSchema.native,
            isHidden: sql<number>`CASE WHEN ${hiddenHoldingSql(sources)} THEN 1 ELSE 0 END`,
        },
    )
    return rows.map(r => ({
        assetId: r.assetId,
        amount: r.amount,
        native: r.native,
        asset: peraAssetFromJoinRow(r, scope.chainId),
        usdPrice: r.usdPrice != null ? new Decimal(r.usdPrice) : null,
        isFavorited: !!r.isFavorited,
        isHidden: !!r.isHidden,
    }))
}

/** Raw holdings row that defers `PeraAsset` materialization to the consumer. */
export type AccountHoldingsLiteRow = PeraAssetJoinRow & {
    /** The address the holding was read from. */
    address: string
    /** The scope the holding was read from. */
    scope: ChainScope
    /** Amount in base units. */
    amount: Decimal
    isFavorited: boolean
    /** USD price per whole unit, or null until the price syncs. */
    usdPrice: Nullable<Decimal>
    /** The USD price's 24h move in percent points (3.18 is +3.18%), or null until a price pass brings one. */
    usdChange24hPercent: Nullable<Decimal>
    /**
     * Read in SQL so a list can find group members without parsing every
     * row's metadata; null when the asset is in no group.
     */
    crossChainAssetGroupId: Nullable<string>
}

/**
 * {@link getAccountHoldingsPage} without building a `PeraAsset` per row. The
 * held-assets list uses this so re-reading thousands of rows doesn't parse
 * metadata for all of them on the JS thread — the burst that blanked the list
 * during sync. Visible rows enrich lazily via {@link assetFromHoldingLiteRow}.
 */
export async function getAccountHoldingsLite(
    params: GetAccountHoldingsLiteParams,
): Promise<AccountHoldingsLiteRow[]> {
    if (params.sources.length === 0) return []
    const rows = await queryHoldingRows(params, {
        usdChange24hPercent: sql<
            Nullable<string>
        >`${AssetPricesSchema.usdChange24hPercent}`,
        crossChainAssetGroupId: sql<
            Nullable<string>
        >`json_extract(${AssetsPeraSchema.peraMetadataJson}, '$.crossChainAssetGroup.id')`,
    })
    const scopes = new Map<string, ChainScope>()
    return rows.map(row => {
        let scope = scopes.get(row.scope)
        if (scope === undefined) {
            scope = parseScopeKey(row.scope)
            scopes.set(row.scope, scope)
        }
        return {
            ...row,
            scope,
            isFavorited: !!row.isFavorited,
            usdPrice: row.usdPrice != null ? new Decimal(row.usdPrice) : null,
            usdChange24hPercent:
                row.usdChange24hPercent != null
                    ? new Decimal(row.usdChange24hPercent)
                    : null,
        }
    })
}

/** An asset an account has a holding row for, on one scope. */
export type AccountHeldAsset = { scope: ChainScope; assetId: string }

export type GetAccountHeldAssetsParams = {
    db?: Database
    sources: readonly AccountHoldingSource[]
}

/**
 * Which assets the sources have a holding row for, zero balances included.
 * Reads only the ids, with no joins or sort, for callers that need membership
 * rather than rows.
 */
export async function getAccountHeldAssets({
    db = getDatabase(),
    sources,
}: GetAccountHeldAssetsParams): Promise<AccountHeldAsset[]> {
    if (sources.length === 0) return []
    const rows = await db
        .select({
            assetId: AccountAssetHoldingsSchema.assetId,
            scope: AccountAssetHoldingsSchema.scope,
        })
        .from(AccountAssetHoldingsSchema)
        .where(isFromSources(sources))
        .all()
    return rows.map(({ assetId, scope }) => ({
        assetId,
        scope: parseScopeKey(scope),
    }))
}

/**
 * Call only for rows you actually render — the parse is cached by raw JSON, so
 * scrolling re-renders stay cheap. Null until node metadata has synced.
 *
 * The native asset falls back to the chain adapter's record rather than null, the same way
 * `useAccountBalancesQuery` treats the enriched rows: its metadata is seeded,
 * never fetched, so a missing row is a local-state failure, and returning null
 * would render the native balance as a skeleton that never resolves.
 */
export const assetFromHoldingLiteRow = (
    row: PeraAssetJoinRow,
    chainId: ChainId,
): Nullable<PeraAsset> =>
    peraAssetFromJoinRow(row, chainId) ??
    (isNativeAssetId(chainId, row.assetId) ? nativeAssetFor(chainId) : null)

/** SQL-expressible collectible orders. Acquisition order is applied by the caller. */
export type CollectibleSqlSortMode =
    | 'titleAsc'
    | 'titleDesc'
    | 'newestFirst'
    | 'oldestFirst'

export type AccountCollectibleLiteRow = PeraAssetJoinRow & {
    /** The scope the holding was read from. */
    scope: ChainScope
    /** Amount held, in base units. Zero means a holding row with none held. */
    amount: Decimal
    /** Pera collectible title; null when metadata hasn't synced. */
    title: Nullable<string>
    collectionName: Nullable<string>
    /** Raw `verification_tier` text; compare against `PeraAssetVerificationTier`. */
    verificationTier: string
    /** The user hid it; the gallery leaves it out unless hidden NFTs are shown. */
    isHidden: boolean
}

export type GetAccountCollectiblesLiteParams = {
    db?: Database
    sources: readonly AccountHoldingSource[]
    /** Omit to order by asset id descending, for callers that re-sort. */
    sortMode?: CollectibleSqlSortMode
    /** Case-insensitive substring match against title / name / collection / asset id. */
    search?: string
    /** When false, collectibles the account holds none of are excluded. */
    includeZeroBalance?: boolean
}

/**
 * An account's collectibles over one or more sources, filtered/searched/sorted
 * **in SQL** in one statement, returned as lite rows that defer `PeraAsset` materialization to the visible ones.
 *
 * Replaces the gallery's old path of reading every holding, shipping all their
 * ids back as a 15k-parameter `IN (…)` list, and parsing every metadata blob
 * on the JS thread.
 */
export async function getAccountCollectiblesLite({
    db = getDatabase(),
    sources,
    sortMode,
    search,
    includeZeroBalance = true,
}: GetAccountCollectiblesLiteParams): Promise<AccountCollectibleLiteRow[]> {
    if (sources.length === 0) return []
    // Built here, not at module scope: a top-level `sql` template dereferences
    // the imported schema at import time, which breaks every consumer that
    // mocks the assets package.
    //
    // Collectible title / collection name live inside `pera_metadata_json`.
    // Reading them with SQLite's `json_extract` keeps sorting and searching in
    // the engine: shipping 15k metadata blobs over the bridge to parse in JS is
    // what made a large NFT gallery take double-digit seconds to first paint.
    const collectibleTitleExpr = sql<
        Nullable<string>
    >`json_extract(${AssetsPeraSchema.peraMetadataJson}, '$.collectible.title')`
    const collectionNameExpr = sql<
        Nullable<string>
    >`json_extract(${AssetsPeraSchema.peraMetadataJson}, '$.collectible.collection.name')`
    // Asset ids are TEXT, so a plain ORDER BY puts '10' before '9'. Length first
    // gives numeric order for chain ids written without leading zeros, and
    // still a stable order for non-numeric ids. Not `CAST(... AS INTEGER)`:
    // SQLite integers are signed 64-bit, and a cast past 2^63-1 saturates
    // silently, so every larger uint64 id would compare equal.
    const assetIdOrderExprs = [
        sql`length(${AccountAssetHoldingsSchema.assetId})`,
        sql`${AccountAssetHoldingsSchema.assetId}`,
    ]

    const conditions = [
        isFromSources(sources),
        eq(AssetsPeraSchema.assetType, PeraAssetType.collectible),
    ]

    if (!includeZeroBalance) {
        conditions.push(ne(AccountAssetHoldingsSchema.amount, new Decimal(0)))
    }

    const term = search?.trim()
    if (term) {
        const pattern = `%${term}%`
        conditions.push(
            or(
                sql`${collectibleTitleExpr} LIKE ${pattern}`,
                sql`${collectionNameExpr} LIKE ${pattern}`,
                like(AssetsNodeSchema.name, pattern),
                like(AccountAssetHoldingsSchema.assetId, pattern),
            )!,
        )
    }

    // COLLATE NOCASE is ASCII-only folding, so non-ASCII titles order slightly
    // differently than a JS localeCompare would — the same trade the holdings
    // list already makes to keep sorting in SQL.
    const titleExpr = sql`COALESCE(${collectibleTitleExpr}, ${AssetsNodeSchema.name}, '')`
    const orderBy = []
    switch (sortMode) {
        case 'titleAsc': {
            orderBy.push(sql`${titleExpr} COLLATE NOCASE ASC`)
            break
        }
        case 'titleDesc': {
            orderBy.push(sql`${titleExpr} COLLATE NOCASE DESC`)
            break
        }
        case 'oldestFirst': {
            orderBy.push(...assetIdOrderExprs.map(expr => sql`${expr} ASC`))
            break
        }
        case 'newestFirst':
        default: {
            orderBy.push(...assetIdOrderExprs.map(expr => sql`${expr} DESC`))
        }
    }
    orderBy.push(...assetIdOrderExprs.map(expr => sql`${expr} DESC`))

    const rows = await db
        .select({
            assetId: AccountAssetHoldingsSchema.assetId,
            scope: AccountAssetHoldingsSchema.scope,
            amount: AccountAssetHoldingsSchema.amount,
            ...peraAssetJoinColumns(),
            title: collectibleTitleExpr,
            collectionName: collectionNameExpr,
            verificationTier: AssetsPeraSchema.verificationTier,
            isHidden: sql<number>`CASE WHEN ${hiddenHoldingSql(sources)} THEN 1 ELSE 0 END`,
        })
        .from(AccountAssetHoldingsSchema)
        // Inner: a collectible is defined by its Pera metadata row.
        .innerJoin(
            AssetsPeraSchema,
            and(
                eq(
                    AccountAssetHoldingsSchema.assetId,
                    AssetsPeraSchema.assetId,
                ),
                eq(AccountAssetHoldingsSchema.scope, AssetsPeraSchema.scope),
            ),
        )
        // Inner too: the old path resolved assets through `assets_node`, so a
        // holding whose node metadata hasn't synced was already invisible.
        // Keeping that at the DB level means no null holes in the grid.
        .innerJoin(
            AssetsNodeSchema,
            and(
                eq(
                    AccountAssetHoldingsSchema.assetId,
                    AssetsNodeSchema.assetId,
                ),
                eq(AccountAssetHoldingsSchema.scope, AssetsNodeSchema.scope),
            ),
        )
        .where(and(...conditions))
        .orderBy(...orderBy)
        .all()

    return rows.map(({ scope, isHidden, ...row }) => ({
        ...row,
        scope: parseScopeKey(scope),
        isHidden: !!isHidden,
    }))
}
