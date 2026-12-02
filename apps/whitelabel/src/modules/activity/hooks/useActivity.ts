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

import { useCallback, useMemo } from 'react'
import type { Decimal } from 'decimal.js'
import {
    chainAccountOf,
    useAccountHoldingSources,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import {
    useStoredAssetsAcrossScopesQuery,
    type PeraAsset,
    type ScopedAssetIds,
} from '@perawallet/wallet-core-assets'
import {
    toScopeKey,
    type ChainId,
    type ChainScope,
    type LocalizedText,
    type TransactionRecord,
    type TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import {
    baseUnitsToDisplayUnits,
    parseRoundTime,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { summarizeHistoryItem } from '@perawallet/wallet-core-transactions'
import { summaryAmountsOf, type AmountPrefix } from '../utils/summaryAmounts'
import {
    TRANSACTION_ROW_TYPES,
    type TransactionEntryRow,
    type TransactionListRow,
} from '../utils/transactionListRows'
import {
    useMergedTransactionHistoryRows,
    type HistoryFeedProps,
    type HistoryFeedSource,
} from './useMergedTransactionHistoryRows'
import { useWithoutSuspiciousRows } from './useWithoutSuspiciousRows'

export type ActivityRowModel = {
    key: string
    chainId: ChainId
    txId: string
    title: LocalizedText
    direction: 'in' | 'out' | 'self'
    counterparty: Nullable<string>
    /** Display units, unsigned: `direction` carries the sign. Null when the row moved no asset. */
    amount: Nullable<Decimal>
    /** The asset's unit name; empty for one that has none. */
    symbol: string
    decimals: number
    /** Null for a record still in flight, which has no time yet. */
    timestamp: Nullable<Date>
    /** `replaced`: a speed-up or cancel landed instead, so this one never will. */
    status: TransactionRecord['status']
}

export type UseActivityParams = {
    assetId?: string
    chainId?: ChainId
    limit?: number
}

export type UseActivityResult = {
    rows: ActivityRowModel[]
    isLoading: boolean
    /** Nothing loaded and the read failed. */
    isLoadFailed: boolean
    retry: () => void
    fetchMore: () => void
    hasMore: boolean
    /**
     * A records search stopped after a run of empty pages. Only the user's
     * Search older resumes it, never reaching the list's end.
     */
    isSearchPaused: boolean
    searchOlder: () => void
    /** What the list shows: its rows, or what stands in for them. */
    listState: 'rows' | 'loading' | 'failed' | 'search-older' | 'empty'
    /** Mount a `TransactionHistoryFeed` per entry: each reads one network. */
    feeds: HistoryFeedProps[]
}

const PREFIX_DIRECTION: Record<AmountPrefix, ActivityRowModel['direction']> = {
    '+': 'in',
    '-': 'out',
}

const isEntryRow = (row: TransactionListRow): row is TransactionEntryRow =>
    row.kind !== TRANSACTION_ROW_TYPES.header

const scopeOf = (row: TransactionEntryRow): ChainScope =>
    row.kind === TRANSACTION_ROW_TYPES.record ? row.record.scope : row.scope

/**
 * Decimals can come straight from a backend that substitutes placeholder facts
 * when its enrichment fails. `Decimal.pow(10, …)` throws on a non-number and
 * inflates on a negative one, and this runs inside the list's memo, so one
 * bad value would take out the whole list.
 */
const safeDecimals = (decimals: number): number =>
    isNaN(decimals) ? 0 : Math.max(0, Math.min(19, decimals))

const timestampOf = (row: TransactionEntryRow): Nullable<Date> => {
    if (row.kind === TRANSACTION_ROW_TYPES.transaction) {
        return parseRoundTime(row.transaction.roundTime)
    }
    return row.record.timestamp === undefined
        ? null
        : new Date(row.record.timestamp)
}

const toActivityRow = (
    row: TransactionEntryRow,
    summary: TransactionSummary,
    assetId: Optional<string>,
    storedAssets: Optional<ReadonlyMap<string, PeraAsset>>,
): ActivityRowModel => {
    const scope = scopeOf(row)
    const amounts = summaryAmountsOf(summary)
    // Filtered to an asset, a row that didn't move it shows no amount rather than another asset's.
    const amount =
        assetId === undefined
            ? amounts[0]
            : amounts.find(entry => entry.assetRef.assetId === assetId)
    const stored = amount
        ? storedAssets?.get(amount.assetRef.assetId)
        : undefined
    // The store's facts win; the summary's own hint covers assets it doesn't hold.
    const decimals = safeDecimals(
        stored?.decimals ?? amount?.display?.decimals ?? 0,
    )
    // The shown amount's own sign wins: a swap row filtered to the asset it paid is an outflow.
    const direction =
        (amount?.prefix && PREFIX_DIRECTION[amount.prefix]) ??
        (summary.direction === 'none' ? 'self' : summary.direction)
    const isRecord = row.kind === TRANSACTION_ROW_TYPES.record

    return {
        key: `${scope.chainId}:${row.key}`,
        chainId: scope.chainId,
        txId: row.key,
        title: summary.title,
        direction,
        counterparty: summary.counterparty ?? null,
        amount: amount
            ? baseUnitsToDisplayUnits(amount.baseUnits, decimals)
            : null,
        symbol: stored?.unitName ?? amount?.display?.symbol ?? '',
        decimals,
        timestamp: timestampOf(row),
        status:
            (isRecord ? row.record.status : row.transaction.status) ??
            'confirmed',
    }
}

const listStateOf = (
    rowCount: number,
    isLoading: boolean,
    isLoadFailed: boolean,
    hasMore: boolean,
): UseActivityResult['listState'] => {
    if (rowCount > 0) return 'rows'
    if (isLoading) return 'loading'
    if (isLoadFailed) return 'failed'
    // Nothing shown yet, but older history may hold rows: never say there's none.
    return hasMore ? 'search-older' : 'empty'
}

/**
 * The selected account's history across its networks, newest first, with
 * suspicious entries (address poisoning, spoofed or flagged tokens) left out.
 */
export const useActivity = ({
    assetId,
    chainId,
    limit,
}: UseActivityParams = {}): UseActivityResult => {
    const account = useSelectedAccount()
    const holdingSources = useAccountHoldingSources(account)
    const sources = useMemo<HistoryFeedSource[]>(() => {
        const bySourceChain = new Map(
            holdingSources.map(source => [source.scope.chainId, source]),
        )
        const read =
            chainId === undefined
                ? holdingSources
                : [bySourceChain.get(chainId)].filter(source => !!source)
        return read.map(source => ({ ...source, assetId }))
    }, [holdingSources, chainId, assetId])

    const merged = useMergedTransactionHistoryRows({ sources })
    const visible = useWithoutSuspiciousRows({
        rows: merged.rows,
        suspectedPoisoningById: merged.suspectedPoisoningById,
        isEnabled: true,
    })

    const entries = useMemo(
        () =>
            visible.filter(isEntryRow).map(row => {
                const scope = scopeOf(row)
                const summary =
                    row.kind === TRANSACTION_ROW_TYPES.record
                        ? row.record.summary
                        : summarizeHistoryItem(
                              row.transaction,
                              account
                                  ? (chainAccountOf(account, scope.chainId)
                                        ?.address ?? '')
                                  : '',
                              scope.chainId,
                          )
                return { row, scope, summary }
            }),
        [visible, account],
    )

    const assetGroups = useMemo<ScopedAssetIds[]>(() => {
        const byScope = new Map<string, ScopedAssetIds>()
        for (const { scope, summary } of entries) {
            const key = toScopeKey(scope)
            const group = byScope.get(key) ?? { scope, assetIds: [] }
            for (const amount of summaryAmountsOf(summary)) {
                group.assetIds.push(amount.assetRef.assetId)
            }
            byScope.set(key, group)
        }
        return [...byScope.values()]
    }, [entries])
    const { assets: storedByScope } =
        useStoredAssetsAcrossScopesQuery(assetGroups)

    const allRows = useMemo(
        () =>
            entries.map(({ row, scope, summary }) =>
                toActivityRow(
                    row,
                    summary,
                    assetId,
                    storedByScope.get(toScopeKey(scope)),
                ),
            ),
        [entries, assetId, storedByScope],
    )
    const rows = useMemo(
        () => (limit === undefined ? allRows : allRows.slice(0, limit)),
        [allRows, limit],
    )

    const { hasNextPage, isSearchPaused, fetchNextPage } = merged
    // Reaching the list's end loads on; it never resumes a paused search.
    const fetchMore = useCallback(() => {
        if (hasNextPage && !isSearchPaused) fetchNextPage()
    }, [hasNextPage, isSearchPaused, fetchNextPage])

    const isLoading = rows.length === 0 && !merged.isFetched
    const hasMore =
        rows.length < allRows.length ||
        merged.hasNextPage ||
        merged.isSearchPaused

    return {
        rows,
        isLoading,
        isLoadFailed: merged.isLoadFailed,
        retry: merged.retry,
        fetchMore,
        searchOlder: merged.searchOlder,
        hasMore,
        isSearchPaused: merged.isSearchPaused,
        listState: listStateOf(
            rows.length,
            isLoading,
            merged.isLoadFailed,
            hasMore,
        ),
        feeds: merged.feeds,
    }
}
