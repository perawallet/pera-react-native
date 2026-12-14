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

import { eq, and, like, not, sql } from 'drizzle-orm'
import { Decimal } from 'decimal.js'
import {
    toScopeKey,
    type ChainId,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { getDatabase, type Database } from '@perawallet/wallet-core-database'
import {
    AssetsNodeSchema,
    AssetsPeraSchema,
    AssetPricesSchema,
    nativeAssetFor,
} from '@perawallet/wallet-core-assets'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { AccountAssetHoldingsSchema } from './schema'
import { holdingJoin } from './holdingJoin'
import { isNotSuspiciousSql } from './holdingSuspicion'
import { countedHoldingSql, hiddenHoldingSql } from './holdingVisibility'

export type AccountPortfolioTotals = {
    /**
     * Display units, price-independent — separate from the USD aggregate so the
     * header can render before the native asset's price syncs.
     */
    nativeAmount: Decimal
    /** USD per whole unit of the native asset; null until its price syncs. */
    nativeUsdPrice: Nullable<Decimal>
    /** USD value of all non-native holdings; rows without a price, that aren't counted (see `countedHoldingSql`), or that the user hid, contribute 0. */
    nonNativeUsdValue: Decimal
    /** The native asset's stored 24h USD price change, in percent points; null until a price pass brings one. */
    nativeUsdChange24hPercent: Nullable<Decimal>
    /** USD the counted non-native holdings with a stored 24h change moved over it, at today's amounts. */
    nonNativeUsdChange24h: Decimal
    /** Today's USD value of those same holdings: the part `nonNativeUsdChange24h` measures. */
    nonNativeUsdValueWithChange24h: Decimal
    /** Number of holdings rows (includes the native holding). */
    holdingsCount: number
    /** While > 0 the enrichment pass is in flight and the total is settling. */
    missingMetadataCount: number
}

/**
 * Splits the native amount and price from the non-native USD value so the
 * header can reflect the native balance before prices sync.
 *
 * The native amount and price are read as TEXT and scaled in JS, so a chain
 * with 18 decimals loses nothing to REAL. Non-native values scale by
 * `CAST('1e' || decimals AS REAL)` rather than `pow`, which SQLite doesn't
 * always ship; that sum is REAL — ample for a displayed total — and wrapped
 * back into Decimal for the app's money convention.
 */
export async function getAccountPortfolioTotals({
    db = getDatabase(),
    accountAddress,
    scope,
}: {
    db?: Database
    accountAddress: string
    scope: ChainScope
}): Promise<AccountPortfolioTotals> {
    const scopeKey = toScopeKey(scope)
    const native = nativeAssetFor(scope.chainId)
    const sources = [{ address: accountAddress, scope }]
    const isCounted = and(
        countedHoldingSql(sources),
        not(hiddenHoldingSql(sources)),
    )!
    const rows = await db
        .select({
            // The primary key leaves at most one native row, so MAX picks it.
            nativeAmount: sql<Nullable<string>>`MAX(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} = ${native.assetId}
                    THEN ${AccountAssetHoldingsSchema.amount} END
            )`,
            nativeUsdPrice: sql<Nullable<string>>`MAX(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} = ${native.assetId}
                    THEN ${AssetPricesSchema.usdPrice} END
            )`,
            nonNativeUsd: sql<Nullable<number>>`COALESCE(SUM(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} <> ${native.assetId}
                    AND ${AssetsNodeSchema.decimals} IS NOT NULL
                    AND ${isCounted}
                    THEN CAST(${AccountAssetHoldingsSchema.amount} AS REAL)
                        / CAST('1e' || ${AssetsNodeSchema.decimals} AS REAL)
                        * CAST(${AssetPricesSchema.usdPrice} AS REAL)
                    ELSE 0 END
            ), 0)`,
            nativeUsdChange24hPercent: sql<Nullable<string>>`MAX(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} = ${native.assetId}
                    THEN ${AssetPricesSchema.usdChange24hPercent} END
            )`,
            // value × p / (100 + p): a price that moved p percent in 24h was value / (1 + p/100) a day ago.
            nonNativeUsdChange24h: sql<Nullable<number>>`COALESCE(SUM(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} <> ${native.assetId}
                    AND ${AssetsNodeSchema.decimals} IS NOT NULL
                    AND CAST(${AssetPricesSchema.usdChange24hPercent} AS REAL) > -100
                    AND ${isCounted}
                    THEN CAST(${AccountAssetHoldingsSchema.amount} AS REAL)
                        / CAST('1e' || ${AssetsNodeSchema.decimals} AS REAL)
                        * CAST(${AssetPricesSchema.usdPrice} AS REAL)
                        * CAST(${AssetPricesSchema.usdChange24hPercent} AS REAL)
                        / (100 + CAST(${AssetPricesSchema.usdChange24hPercent} AS REAL))
                    ELSE 0 END
            ), 0)`,
            nonNativeUsdWithChange24h: sql<Nullable<number>>`COALESCE(SUM(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} <> ${native.assetId}
                    AND ${AssetsNodeSchema.decimals} IS NOT NULL
                    AND CAST(${AssetPricesSchema.usdChange24hPercent} AS REAL) > -100
                    AND ${isCounted}
                    THEN CAST(${AccountAssetHoldingsSchema.amount} AS REAL)
                        / CAST('1e' || ${AssetsNodeSchema.decimals} AS REAL)
                        * CAST(${AssetPricesSchema.usdPrice} AS REAL)
                    ELSE 0 END
            ), 0)`,
            count: sql<number>`COUNT(*)`,
            missingMetadata: sql<number>`COALESCE(SUM(
                CASE WHEN ${AccountAssetHoldingsSchema.assetId} <> ${native.assetId}
                    AND ${AssetsNodeSchema.decimals} IS NULL
                    THEN 1 ELSE 0 END
            ), 0)`,
        })
        .from(AccountAssetHoldingsSchema)
        .leftJoin(AssetsNodeSchema, holdingJoin(AssetsNodeSchema))
        .leftJoin(AssetPricesSchema, holdingJoin(AssetPricesSchema))
        .leftJoin(AssetsPeraSchema, holdingJoin(AssetsPeraSchema))
        .where(
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
                eq(AccountAssetHoldingsSchema.scope, scopeKey),
            ),
        )
        .all()

    const row = rows[0]
    return {
        nativeAmount: baseUnitsToDisplayUnits(
            row?.nativeAmount ?? 0,
            native.decimals,
        ),
        nativeUsdPrice:
            row?.nativeUsdPrice != null
                ? new Decimal(row.nativeUsdPrice)
                : null,
        nonNativeUsdValue: new Decimal(row?.nonNativeUsd ?? 0),
        nativeUsdChange24hPercent:
            row?.nativeUsdChange24hPercent != null
                ? new Decimal(row.nativeUsdChange24hPercent)
                : null,
        nonNativeUsdChange24h: new Decimal(row?.nonNativeUsdChange24h ?? 0),
        nonNativeUsdValueWithChange24h: new Decimal(
            row?.nonNativeUsdWithChange24h ?? 0,
        ),
        holdingsCount: row?.count ?? 0,
        missingMetadataCount: row?.missingMetadata ?? 0,
    }
}

/**
 * Networks of `chainId` on which the account holds a non-zero balance of any
 * asset: a token with no native coin beside it is still lost with the keys.
 *
 * EVM addresses receive tokens unasked, so a token Pera flags `suspicious` is
 * left out. An unflagged airdrop still counts: nothing tells it from real funds.
 *
 * Deliberately unfiltered by network: a warning about losing access to an
 * account must not vanish because the user switched to a network where that
 * account happens to be empty. Only networks a prior sync persisted rows for
 * are visible — one never visited on this install contributes nothing.
 */
export async function getAccountFundedNetworks({
    db = getDatabase(),
    accountAddress,
    chainId,
}: {
    db?: Database
    accountAddress: string
    chainId: ChainId
}): Promise<string[]> {
    const rows = await db
        .selectDistinct({ network: AccountAssetHoldingsSchema.scope })
        .from(AccountAssetHoldingsSchema)
        .leftJoin(AssetsPeraSchema, holdingJoin(AssetsPeraSchema))
        .where(
            and(
                eq(AccountAssetHoldingsSchema.accountAddress, accountAddress),
                isNotSuspiciousSql(),
                // EVM chains share one address, so the chain must scope it.
                like(AccountAssetHoldingsSchema.scope, `${chainId}/%`),
                // Amounts are stored as TEXT; compare numerically so '0' and a
                // padded zero both read as unfunded.
                sql`CAST(${AccountAssetHoldingsSchema.amount} AS REAL) > 0`,
            ),
        )
        .all()

    return rows.map(row => row.network)
}
