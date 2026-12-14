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

import { sql } from 'drizzle-orm'
import {
    forEachWriteChunk,
    getDatabase,
    initializeDatabase,
    type Database,
} from '@perawallet/wallet-core-database'
import { toError, type Optional } from '@perawallet/wallet-core-shared'
import type { DatabaseService } from '@perawallet/wallet-extension-platform'
import { algorandAddress } from '../data/generators'
import type { UpgradeCheckCaseRecord } from './protocol'
import {
    fixtureDatabasesFor,
    type FixturePlatform,
} from './releaseFixtureDatabases'
import {
    DATABASE_NAME,
    bundledMigrationTags,
    failedCase,
    findMigrationProblems,
    loadDump,
    readAppliedTags,
    readMigratedDatabase,
    resetDatabaseFile,
} from './sqliteChecks'

export type ProductionDatabaseProfile = {
    accounts: number
    assets: number
    /** Holdings of account 0, the one large wallet. */
    heavyAccountHoldings: number
    /** Holdings of every other account. */
    holdingsPerAccount: number
    /** History rows of account 0, each with its `account_transactions` row. */
    transactions: number
    nameCacheEntries: number
    phishingDomains: number
    phishingAddresses: number
}

// Accounts, assets, holdings and history are the bench XL scale. The phishing
// counts are the bundled snapshot's line counts, which a fresh install writes.
export const PRODUCTION_DATABASE_PROFILE: ProductionDatabaseProfile = {
    accounts: 200,
    assets: 10_000,
    heavyAccountHoldings: 10_000,
    holdingsPerAccount: 20,
    transactions: 20_000,
    nameCacheEntries: 200,
    phishingDomains: 163_917,
    phishingAddresses: 652,
}

// Frozen: the oldest committed release, so its schema never changes and the
// raw fill below stays valid. Everything before it shipped and can't change.
export const LARGE_DATABASE_START_RELEASE = 'v7.2.3'

// Half of iOS's ~20 s launch watchdog, so a phone twice as slow as the
// simulator still makes it.
export const LARGE_DATABASE_BUDGET_MS = 10_000

const SCOPE = 'algorand/mainnet'
const FIRST_ASSET_ID = 10_000_000
const CREATOR = algorandAddress(900_000)
const NOW = 1_794_562_896_000
const WRITE_CHUNK = 500
const PHISHING_SOURCES = ['metamask', 'polkadot'] as const

const text = (value: string): string => `'${value.replaceAll("'", "''")}'`

// Raw statements carry no `?`: the proxy would read one as a bind parameter.
const insertRows = async (
    db: Database,
    table: string,
    columns: readonly string[],
    rows: readonly string[],
): Promise<void> => {
    await db.run(sql.raw('BEGIN'))
    try {
        await forEachWriteChunk(
            rows,
            chunk =>
                db.run(
                    sql.raw(
                        `INSERT INTO ${table} (${columns.join(', ')}) VALUES ${chunk.join(', ')}`,
                    ),
                ),
            WRITE_CHUNK,
        )
        await db.run(sql.raw('COMMIT'))
    } catch (error) {
        try {
            await db.run(sql.raw('ROLLBACK'))
        } catch {
            // allow-swallow: the connection may be unusable; the original error is rethrown below
        }
        throw error
    }
}

const range = (count: number): number[] =>
    Array.from({ length: count }, (_, i) => i)

const assetId = (index: number): string => String(FIRST_ASSET_ID + index)

const heldAssetIndexes = (
    accountIndex: number,
    profile: ProductionDatabaseProfile,
): number[] =>
    accountIndex === 0
        ? range(Math.min(profile.heavyAccountHoldings, profile.assets))
        : range(profile.holdingsPerAccount).map(
              j => (accountIndex * 37 + j) % profile.assets,
          )

const transactionId = (index: number): string =>
    `BENCH${String(index).padStart(47, '0')}`

/**
 * Writes the rows a long-lived wallet's tables hold, as the v7.2.3 schema
 * has them. Raw SQL on purpose: a repository follows the current schema and
 * would break at the next migration.
 */
export const fillProductionRows = async (
    db: Database,
    profile: ProductionDatabaseProfile,
): Promise<void> => {
    const assetIndexes = range(profile.assets)
    await insertRows(
        db,
        'assets_node',
        [
            'asset_id',
            'scope',
            'decimals',
            'total_supply',
            'name',
            'unit_name',
            'url',
            'metadata',
            'updated_at',
            'chain_data',
        ],
        assetIndexes.map(
            i =>
                `(${text(assetId(i))}, ${text(SCOPE)}, 6, '1000000000', ${text(`Production Asset ${i}`)}, ${text(`P${i}`)}, NULL, NULL, ${NOW}, ${text(`{"family":"algorand","creatorAddress":"${CREATOR}"}`)})`,
        ),
    )
    await insertRows(
        db,
        'assets_pera',
        [
            'asset_id',
            'scope',
            'verification_tier',
            'is_deleted',
            'is_favorited',
            'asset_type',
            'pera_metadata_json',
            'updated_at',
            'first_seen_at',
        ],
        assetIndexes.map(
            i =>
                `(${text(assetId(i))}, ${text(SCOPE)}, 'unverified', 0, 0, 'standard_asset', '{"isDeleted":false,"verificationTier":"unverified","type":"standard_asset"}', ${NOW}, ${NOW})`,
        ),
    )
    await insertRows(
        db,
        'asset_prices',
        ['asset_id', 'scope', 'usd_price', 'updated_at'],
        assetIndexes.map(
            i =>
                `(${text(assetId(i))}, ${text(SCOPE)}, ${text(String(0.01 + (i % 97) / 10))}, ${NOW})`,
        ),
    )

    const accountIndexes = range(profile.accounts)
    await insertRows(
        db,
        'account_chain_state',
        [
            'account_address',
            'scope',
            'native_balance',
            'chain_data',
            'updated_at',
        ],
        accountIndexes.map(
            a =>
                `(${text(algorandAddress(a))}, ${text(SCOPE)}, '5000000000', ${text(`{"family":"algorand","minBalance":"${(heldAssetIndexes(a, profile).length + 1) * 100_000}","status":"Offline","totalAssetsOptedIn":${heldAssetIndexes(a, profile).length},"totalCreatedAssets":0,"totalAppsOptedIn":0}`)}, ${NOW})`,
        ),
    )
    await insertRows(
        db,
        'account_asset_holdings',
        [
            'account_address',
            'asset_id',
            'scope',
            'amount',
            'updated_at',
            'native',
        ],
        accountIndexes.flatMap(a =>
            heldAssetIndexes(a, profile).map(
                i =>
                    `(${text(algorandAddress(a))}, ${text(assetId(i))}, ${text(SCOPE)}, ${text(String((i + 1) * 1000))}, ${NOW}, '{"family":"algorand","isFrozen":false}')`,
            ),
        ),
    )

    const heavyAddress = algorandAddress(0)
    const transactionIndexes = range(profile.transactions)
    await insertRows(
        db,
        'transactions',
        [
            'id',
            'scope',
            'tx_type',
            'sender',
            'asset_sender',
            'receiver',
            'status',
            'fee',
            'amount',
            'asset_json',
            'interpreted_meaning_json',
            'balance_impacts_json',
            'chain_data',
            'updated_at',
        ],
        transactionIndexes.map(
            i =>
                `(${text(transactionId(i))}, ${text(SCOPE)}, 'pay', ${text(i % 2 === 0 ? heavyAddress : CREATOR)}, NULL, ${text(i % 2 === 0 ? CREATOR : heavyAddress)}, 'confirmed', '1000', ${text(String((i + 1) * 1000))}, NULL, NULL, NULL, '{"family":"algorand","groupId":null,"closeTo":null,"closeAmount":null,"applicationId":null,"innerTransactionCount":null,"swapGroupDetail":null}', ${NOW})`,
        ),
    )
    await insertRows(
        db,
        'account_transactions',
        [
            'account_address',
            'transaction_id',
            'scope',
            'asset_id',
            'round_time',
        ],
        transactionIndexes.map(
            i =>
                `(${text(heavyAddress)}, ${text(transactionId(i))}, ${text(SCOPE)}, NULL, ${1_700_000_000 - i * 60})`,
        ),
    )

    // 0027 deletes the named ones, so half the rows give it something to do.
    await insertRows(
        db,
        'name_cache',
        ['address', 'scope', 'name', 'image', 'source', 'updated_at'],
        range(profile.nameCacheEntries).map(
            i =>
                `(${text(algorandAddress(1000 + i))}, ${text(SCOPE)}, ${i % 2 === 0 ? text(`name-${i}.algo`) : 'NULL'}, NULL, 'nfd', ${NOW})`,
        ),
    )

    await insertRows(
        db,
        'phishing_list_domains',
        ['source', 'generation', 'kind', 'domain'],
        range(profile.phishingDomains).map(
            i =>
                `(${text(PHISHING_SOURCES[i % PHISHING_SOURCES.length])}, 1, 'deny', ${text(`scam-${i}.example.test`)})`,
        ),
    )
    await insertRows(
        db,
        'phishing_list_addresses',
        ['source', 'generation', 'address'],
        range(profile.phishingAddresses).map(
            i =>
                `('mew-darklist', 1, ${text(`0x${i.toString(16).padStart(40, '0')}`)})`,
        ),
    )
}

export type MigrationTiming = { tag: string; ms: number }

/** Each migration's time is the gap since the one before it; the first counts from `startedAt`. */
export const migrationTimings = (
    rows: ReadonlyArray<{ tag: string; createdAt: number }>,
    startedAt: number,
): MigrationTiming[] =>
    rows.map(({ tag, createdAt }, i) => ({
        tag,
        ms: Math.max(
            0,
            createdAt - (i === 0 ? startedAt : rows[i - 1].createdAt),
        ),
    }))

export const findBudgetProblems = (
    totalMs: number,
    timings: readonly MigrationTiming[],
    budgetMs: number,
): string[] => {
    if (totalMs <= budgetMs) return []
    const slowest = timings.reduce<Optional<MigrationTiming>>(
        (worst, timing) => (worst && worst.ms >= timing.ms ? worst : timing),
        undefined,
    )
    return [
        `launch took ${totalMs} ms, over the ${budgetMs} ms budget` +
            (slowest
                ? `; slowest migration ${slowest.tag} took ${slowest.ms} ms`
                : ''),
    ]
}

const FILLED_TABLES = [
    'assets_node',
    'assets_pera',
    'asset_prices',
    'account_chain_state',
    'account_asset_holdings',
    'transactions',
    'account_transactions',
    'name_cache',
    'phishing_list_domains',
    'phishing_list_addresses',
] as const

type FilledTable = (typeof FILLED_TABLES)[number]

const expectedRowCounts = (
    profile: ProductionDatabaseProfile,
): Record<FilledTable, number> => ({
    // The dump already holds the native asset's four rows.
    assets_node: profile.assets,
    assets_pera: profile.assets,
    asset_prices: profile.assets,
    account_chain_state: profile.accounts,
    account_asset_holdings:
        Math.min(profile.heavyAccountHoldings, profile.assets) +
        (profile.accounts - 1) * profile.holdingsPerAccount,
    transactions: profile.transactions,
    account_transactions: profile.transactions,
    name_cache: profile.nameCacheEntries,
    phishing_list_domains: profile.phishingDomains,
    phishing_list_addresses: profile.phishingAddresses,
})

export const findFillProblems = (
    counts: Record<string, number>,
    profile: ProductionDatabaseProfile,
): string[] =>
    Object.entries(expectedRowCounts(profile)).flatMap(([table, expected]) =>
        (counts[table] ?? 0) < expected
            ? [
                  `${table} has ${counts[table] ?? 0} rows, the profile asks for ${expected}`,
              ]
            : [],
    )

const countRows = async (db: Database): Promise<Record<string, number>> => {
    const counts: Record<string, number> = {}
    for (const table of FILLED_TABLES) {
        const [[count]] = await db.values<[number]>(
            sql.raw(`SELECT COUNT(*) FROM ${table}`),
        )
        counts[table] = count
    }
    return counts
}

export const checkLargeDatabase = async (
    service: DatabaseService,
    platform: FixturePlatform,
): Promise<UpgradeCheckCaseRecord> => {
    const caseId = 'sqlite/large'
    const fixture = fixtureDatabasesFor(platform).find(
        ({ tag }) => tag === LARGE_DATABASE_START_RELEASE,
    )
    if (!fixture) {
        return failedCase(caseId, [
            `no ${platform} fixture for ${LARGE_DATABASE_START_RELEASE}`,
        ])
    }
    try {
        await resetDatabaseFile(service)
        await loadDump(service, fixture.dumpSql)
        const filling = await service.getDatabase(DATABASE_NAME)
        const dumpTags = new Set(await readAppliedTags(filling))

        const fillStartedAt = Date.now()
        await fillProductionRows(filling, PRODUCTION_DATABASE_PROFILE)
        const fillMs = Date.now() - fillStartedAt
        const rowCounts = await countRows(filling)

        // Closed so the timed run pays the open a launch pays.
        await service.close(DATABASE_NAME)
        const startedAt = Date.now()
        await initializeDatabase(service)
        const totalMs = Date.now() - startedAt

        const migrated = getDatabase()
        const applied = await migrated.values<[string, number]>(
            sql`SELECT tag, created_at FROM __drizzle_migrations ORDER BY id`,
        )
        const timings = migrationTimings(
            applied
                .filter(([tag]) => !dumpTags.has(tag))
                .map(([tag, createdAt]) => ({ tag, createdAt })),
            startedAt,
        )
        const report = await readMigratedDatabase(migrated)
        const problems = [
            ...findFillProblems(rowCounts, PRODUCTION_DATABASE_PROFILE),
            ...findMigrationProblems(report, bundledMigrationTags()),
            ...findBudgetProblems(totalMs, timings, LARGE_DATABASE_BUDGET_MS),
        ]
        return {
            event: 'case',
            phase: 'sqlite',
            caseId,
            passed: problems.length === 0,
            problems,
            detail: {
                fromTag: fixture.tag,
                sqliteVersion: report.sqliteVersion,
                totalMs,
                budgetMs: LARGE_DATABASE_BUDGET_MS,
                fillMs,
                ranMigrations: timings.length,
                slowest: [...timings].sort((a, b) => b.ms - a.ms).slice(0, 5),
                rowCounts,
            },
        }
    } catch (error) {
        const { name, message } = toError(error)
        return failedCase(caseId, [`the large run threw ${name}: ${message}`])
    }
}
