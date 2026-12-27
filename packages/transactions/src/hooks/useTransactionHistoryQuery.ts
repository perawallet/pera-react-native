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

import { useEffect, useMemo, useRef } from 'react'
import { useInfiniteQuery, onlineManager, hashKey } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { openDatabaseSession } from '@perawallet/wallet-core-database'
import {
    localDayRange,
    type Maybe,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    getOpenSubmissionAttempts,
    type SubmissionAttempt,
} from '@perawallet/wallet-core-signing'
import {
    fetchTransactionHistory,
    fetchMoreTransactions,
} from '../history-adapter'
import { MAX_PENDING_HISTORY_ROWS } from '../pending-history'
import {
    historyReadRetryDelay,
    shouldRetryHistoryRead,
} from './historyReadRetry'
import { transactionQueryKeys } from './querykeys'
import {
    TransactionHistoryStatuses,
    type TransactionHistoryItem,
    type TransactionHistoryResult,
} from '../models/types'
import { getTransactionHistory } from '../db'
import { persistTransactionsToDb } from './useTransactionHistoryDb'

/**
 * Rows per page, for both the SQLite read and the API request. 100 is the
 * endpoint's ceiling; the module-wide `DEFAULT_ITEMS_PER_PAGE` of 25 meant a
 * footer spinner every 25 rows once the local cache ran out. Kept as one
 * number so a DB page and an API page stay the same depth — a DB page shorter
 * than the request is what signals SQLite is exhausted.
 */
const HISTORY_PAGE_SIZE = 100

/**
 * API pages one `fetchNextPage` reads past when each holds only rows already
 * listed. A cached day far longer than a page would otherwise be walked in one
 * call, which loses every page read if a later one fails.
 */
const MAX_READ_AHEAD_PAGES = 5

/** Sentinel `nextUrl`s: the next page comes from SQLite / from the API. */
const DB_CURSOR = '__load_more_from_db__'
const API_CURSOR = '__load_more_from_api__'

type DbPageParam = {
    type: 'db'
    /** Inclusive round-time cursor; the next read starts here. */
    atOrBeforeRoundTime: number
    /**
     * TXIDs already held at exactly {@link atOrBeforeRoundTime}. The cursor is
     * inclusive so an atomic group sharing that round time isn't cut in half,
     * which means the rows we already have come back and must be dropped.
     */
    boundaryTxIds: string[]
}

type ApiPageParam = {
    type: 'api'
    url: string
    /** Round time of the oldest carried-over tx (seeds API `before_time`). */
    beforeRoundTime?: number
    /** Every transaction already loaded; `before_time` is a whole day, so pages overlap. */
    heldTxIds: string[]
}

/** The day-grain date the API filters by. */
const toUtcDay = (seconds: number): string =>
    new Date(seconds * 1000).toISOString().split('T')[0]

/** Drops what the API's UTC days hold outside `from` (inclusive) to `until`. */
const trimToRange = (
    result: TransactionHistoryResult,
    from: Optional<number>,
    until: Optional<number>,
): TransactionHistoryResult => {
    const isBefore = (tx: TransactionHistoryItem) =>
        from !== undefined && tx.roundTime < from
    return {
        ...result,
        transactions: result.transactions.filter(
            tx =>
                !isBefore(tx) && (until === undefined || tx.roundTime < until),
        ),
        // Newest first: past the range start, no later page has a row to show.
        pagination: result.transactions.some(isBefore)
            ? { ...result.pagination, hasNextPage: false, nextUrl: null }
            : result.pagination,
    }
}

/** `null` = initial DB read; otherwise a DB cursor page or an API page. */
type PageParam = Nullable<DbPageParam | ApiPageParam>

// A pending row stands in for a real one, so it has no round and holds no id.
const isPending = ({ status }: TransactionHistoryItem): boolean =>
    status === TransactionHistoryStatuses.PENDING

/**
 * Oldest confirmed transaction across every loaded page. Pages arrive
 * newest-first, so this walks back from the end — and skips pages that dedupe emptied, which a
 * plain "last page's last row" lookup would trip over.
 */
const findOldestLoaded = (
    pages: TransactionHistoryResult[],
): Maybe<TransactionHistoryItem> => {
    for (let index = pages.length - 1; index >= 0; index--) {
        const oldest = pages[index].transactions.findLast(tx => !isPending(tx))
        if (oldest) return oldest
    }
    return undefined
}

/**
 * Parameters for the useTransactionHistoryQuery hook.
 */
export type UseTransactionHistoryQueryParams = {
    /** The Algorand account address to fetch transactions for */
    accountAddress: string
    scope: ChainScope
    /** Optional: Filter transactions to only show those involving a specific asset */
    assetId?: string
    /** Optional: First day to include, on the device's calendar (YYYY-MM-DD) */
    afterTime?: string
    /** Optional: Last day to include, on the device's calendar (YYYY-MM-DD) */
    beforeTime?: string
    /** Optional: rows per page. Defaults to the endpoint's 100-row ceiling. */
    limit?: number
    /** Optional: Whether the query is enabled */
    isEnabled?: boolean
}

/**
 * Return type for useTransactionHistoryQuery.
 * Abstracts away React Query internals to provide a clean, stable API.
 */
export type UseTransactionHistoryQueryResult = {
    /** All transactions fetched across all pages */
    transactions: TransactionHistoryItem[]
    /** Whether the initial data is being fetched */
    isLoading: boolean
    /**
     * Whether the query has resolved at least once. False while the query is
     * disabled (no account address yet), which `isLoading` cannot express —
     * a disabled query reports `isLoading: false` with no data, so consumers
     * that gate an empty state on `!isLoading` flash "no transactions" before
     * the first read. Gate empty states on this instead.
     */
    isFetched: boolean
    /** Any page in flight, a refetch included. */
    isFetching: boolean
    /** Whether more data is being fetched */
    isFetchingNextPage: boolean
    /** Whether there was an error */
    isError: boolean
    /**
     * Whether the query is paused because the app is offline. Always `false`
     * here (the query runs offline via networkMode: 'always'); exposed so
     * consumers share the paused-aware render-state contract with pure-network
     * queries. See `getQueryRenderState` in `@perawallet/wallet-core-shared`.
     */
    isPaused: boolean
    /** The error if one occurred */
    error: Nullable<Error>
    /** Whether there are more pages to fetch */
    hasNextPage: boolean
    /** Function to fetch the next page */
    fetchNextPage: () => void
    /** Function to refetch the data */
    refetch: () => void
}

/**
 * Synthesizes a list row for a broadcast attempt that has not yet been
 * definitively resolved. The real row replaces it (same txid) once the
 * reconciler confirms it, so the transaction appears in history exactly once.
 */
const toPendingHistoryItem = (
    attempt: SubmissionAttempt,
    accountAddress: string,
): TransactionHistoryItem => ({
    id: attempt.txIds[0] ?? attempt.id,
    txType: '',
    sender: attempt.sender ?? accountAddress,
    assetSender: null,
    receiver: null,
    confirmedRound: 0,
    roundTime: Math.floor(attempt.createdAt / 1000),
    fee: new Decimal(0),
    amount: null,
    asset: null,
    interpretedMeaning: null,
    balanceImpacts: [],
    status: TransactionHistoryStatuses.PENDING,
    chainData: null,
})

/**
 * Open submission attempts surfaced as pending history rows — only on the
 * unfiltered first page, where the whole history renders. Filtered views
 * (asset, date range) skip them: their asset/round is not yet known.
 */
const buildPendingHistoryItems = async ({
    accountAddress,
    scope,
}: {
    accountAddress: string
    scope: ChainScope
}): Promise<TransactionHistoryItem[]> => {
    // Scoped in SQL: history renders per account, and a row without a
    // recorded sender can't be attributed to one.
    const attempts = await getOpenSubmissionAttempts({
        scope,
        sender: accountAddress,
        limit: MAX_PENDING_HISTORY_ROWS,
    })
    return attempts.map(attempt =>
        toPendingHistoryItem(attempt, accountAddress),
    )
}

/**
 * Hook for fetching transaction history with DB-first reads and infinite scrolling.
 *
 * Pages walk the local database (populated by the sync service) on a round-time
 * cursor for as long as it has rows, then continue against the API, persisting
 * what they fetch. Only crossing that boundary costs a network round trip.
 */
export const useTransactionHistoryQuery = (
    params: UseTransactionHistoryQueryParams,
): UseTransactionHistoryQueryResult => {
    const {
        accountAddress,
        scope,
        assetId,
        afterTime,
        beforeTime,
        limit = HISTORY_PAGE_SIZE,
        isEnabled = true,
    } = params

    const queryKey = transactionQueryKeys.historyWithFilters(
        accountAddress,
        scope,
        {
            assetId,
            afterTime,
            beforeTime,
            limit,
        },
    )

    const isUnfiltered =
        assetId === undefined &&
        afterTime === undefined &&
        beforeTime === undefined

    const from = localDayRange(afterTime)?.start
    const until = localDayRange(beforeTime)?.end
    const apiAfterTime = from === undefined ? undefined : toUtcDay(from)
    const apiBeforeTime = until === undefined ? undefined : toUtcDay(until - 1)

    const fetchMoreInRange = async (
        url: string,
        signal: AbortSignal,
    ): Promise<TransactionHistoryResult> => {
        const result = await fetchMoreTransactions({
            url,
            scope,
            // Only meaningful on indexer-backed networks (see
            // `hasPeraBackend`), which have no replayable
            // pagination URL and need the address alongside the
            // cursor. Harmless to pass on Pera-backed networks.
            accountAddress,
            // Indexer-backed networks only: the indexer's
            // next-token does not encode these filters the way the
            // Pera path's absolute `url` does — omitting them here
            // would silently widen a filtered list (one asset, or a
            // date range) back to everything from page 2 onward.
            // Harmless to pass on Pera-backed networks.
            assetId,
            afterTime: apiAfterTime,
            beforeTime: apiBeforeTime,
            limit,
            signal,
        })
        return keepInRange(result, signal)
    }

    // An empty list never asks for its next page, so a page trimmed down to
    // nothing is read past here.
    const keepInRange = (
        result: TransactionHistoryResult,
        signal: AbortSignal,
    ): TransactionHistoryResult | Promise<TransactionHistoryResult> => {
        const kept = trimToRange(result, from, until)
        const { nextUrl } = kept.pagination
        const isAllTrimmed =
            result.transactions.length > 0 && kept.transactions.length === 0
        return isAllTrimmed && nextUrl !== null && !signal.aborted
            ? fetchMoreInRange(nextUrl, signal)
            : kept
    }

    // Reads past a page that adds no row, which would not grow the list. Past
    // the cap the empty page is returned with its cursor, so the pages read so
    // far are kept and the next call carries on from there.
    const keepUnheld = async (
        result: TransactionHistoryResult,
        heldTxIds: ReadonlySet<string>,
        signal: AbortSignal,
    ): Promise<TransactionHistoryResult> => {
        let page = result
        for (let readAhead = 0; ; readAhead++) {
            const transactions = page.transactions.filter(
                tx => !heldTxIds.has(tx.id),
            )
            const { nextUrl } = page.pagination
            const isAllHeld =
                page.transactions.length > 0 && transactions.length === 0
            if (
                !isAllHeld ||
                nextUrl === null ||
                readAhead >= MAX_READ_AHEAD_PAGES ||
                signal.aborted
            ) {
                return { ...page, transactions }
            }
            page = await fetchMoreInRange(nextUrl, signal)
        }
    }

    const query = useInfiniteQuery({
        queryKey,
        queryFn: async (context: {
            pageParam: PageParam
            signal: AbortSignal
        }): Promise<TransactionHistoryResult> => {
            const { pageParam } = context
            // DB pages: the first read and every cursor page after it. Only
            // once SQLite runs dry does pagination cross to the network —
            // crossing earlier would refetch already-synced history over the
            // wire whenever the user scrolls back through it.
            if (pageParam == null || pageParam.type === 'db') {
                const alreadyHeld = new Set(pageParam?.boundaryTxIds ?? [])
                // The held rows come back first, and enough of them could
                // otherwise fill every page.
                const readLimit = limit + alreadyHeld.size
                const rows = await getTransactionHistory({
                    accountAddress,
                    scope,
                    assetId,
                    afterTime,
                    beforeTime,
                    limit: readLimit,
                    atOrBeforeRoundTime: pageParam?.atOrBeforeRoundTime,
                })

                const dbTransactions =
                    alreadyHeld.size > 0
                        ? rows.filter(tx => !alreadyHeld.has(tx.id))
                        : rows

                let transactions = dbTransactions
                // First unfiltered page only: prepend broadcast-but-unresolved
                // attempts as pending rows, deduped against what SQLite
                // already holds (a confirmed row may exist while the ledger
                // row is still open).
                if (pageParam == null && isUnfiltered) {
                    const pending = await buildPendingHistoryItems({
                        accountAddress,
                        scope,
                    })
                    // The real row always wins: a synthetic entry carries no
                    // amount or interpreted meaning, so shadowing a row SQLite
                    // already holds would blank a confirmed transaction until
                    // the reconciler settles.
                    const heldIds = new Set(dbTransactions.map(tx => tx.id))
                    const unheld = pending.filter(tx => !heldIds.has(tx.id))
                    if (unheld.length > 0) {
                        transactions = [...unheld, ...dbTransactions]
                    }
                }

                // Gauged on the raw row count, not the deduped one: a page
                // that filled up in SQLite has more behind it even when the
                // boundary filter emptied what we kept.
                const hasMoreInDb = rows.length >= readLimit

                return {
                    transactions,
                    // Always continue. A short DB page means SQLite is
                    // exhausted, not that history ended — the API page decides
                    // that. Terminating here stranded partially-synced
                    // accounts on whatever few rows had landed.
                    pagination: {
                        hasNextPage: true,
                        hasPreviousPage: pageParam != null,
                        nextUrl: hasMoreInDb ? DB_CURSOR : API_CURSOR,
                        previousUrl: null,
                        totalFetched: dbTransactions.length,
                    },
                    currentRound: 0,
                }
            }

            // Past this point SQLite is exhausted and the page can only come
            // from the network. Because networkMode is
            // 'always' (so the first DB page loads offline), the queryFn also
            // runs for load-more while offline — guard it here so an offline
            // load-more resolves with a terminal page instead of throwing. That
            // keeps the DB-backed first page rendered and the query out of
            // `isError`; pagination resumes once connectivity returns.
            // Note: onlineManager.isOnline is a method, not a property.
            if (!onlineManager.isOnline()) {
                return {
                    transactions: [],
                    pagination: {
                        hasNextPage: false,
                        hasPreviousPage: true,
                        nextUrl: null,
                        previousUrl: null,
                        totalFetched: 0,
                    },
                    currentRound: 0,
                }
            }

            // Read here, not above: a query whose signal was read is cancelled
            // when its last observer leaves, which a SQLite page has no need of.
            const { signal } = context
            const session = openDatabaseSession()

            // Only the first API page has no URL of its own yet.
            const page =
                pageParam.url === API_CURSOR
                    ? await keepInRange(
                          await fetchTransactionHistory({
                              accountAddress,
                              scope,
                              assetId,
                              afterTime: apiAfterTime,
                              beforeTime:
                                  pageParam.beforeRoundTime === undefined
                                      ? apiBeforeTime
                                      : toUtcDay(pageParam.beforeRoundTime),
                              limit,
                              signal,
                          }),
                          signal,
                      )
                    : await fetchMoreInRange(pageParam.url, signal)
            const result = await keepUnheld(
                page,
                new Set(pageParam.heldTxIds),
                signal,
            )

            // Unfiltered pages only: SQLite is read back as contiguous
            // history, and a filtered page skips the rows in between.
            if (isUnfiltered && result.transactions.length > 0) {
                void persistTransactionsToDb(
                    result.transactions,
                    accountAddress,
                    scope,
                    session,
                )
            }

            return result
        },
        initialPageParam: null as PageParam,
        getNextPageParam: (
            lastPage: TransactionHistoryResult,
            allPages: TransactionHistoryResult[],
        ): Maybe<DbPageParam | ApiPageParam> => {
            const { nextUrl } = lastPage.pagination
            if (nextUrl === null) return undefined

            // Oldest across all pages, not just the last one: a page the
            // boundary filter emptied still has to hand a cursor forward.
            const oldest = findOldestLoaded(allPages)

            if (!oldest) {
                // Nothing cached at all — the initial sync hasn't written this
                // account's history yet. Fetch the API's newest page with no
                // cursor rather than declaring the account empty.
                return nextUrl === DB_CURSOR
                    ? undefined
                    : { type: 'api', url: nextUrl, heldTxIds: [] }
            }

            // Query core asks for this on every render, so each branch walks
            // the loaded rows no more than it has to.
            if (nextUrl === DB_CURSOR) {
                const boundaryTxIds = allPages
                    .flatMap(page => page.transactions)
                    .filter(
                        tx =>
                            !isPending(tx) && tx.roundTime === oldest.roundTime,
                    )
                    .map(tx => tx.id)

                return {
                    type: 'db',
                    atOrBeforeRoundTime: oldest.roundTime,
                    // Accumulated across pages, not taken from the last one:
                    // a round time holding more rows than a page can carry
                    // would otherwise re-serve the earlier pages' rows and
                    // never advance.
                    boundaryTxIds,
                }
            }

            const heldTxIds = allPages
                .flatMap(page => page.transactions)
                .filter(tx => !isPending(tx))
                .map(tx => tx.id)

            if (nextUrl === API_CURSOR) {
                return {
                    type: 'api',
                    url: API_CURSOR,
                    beforeRoundTime: oldest.roundTime,
                    heldTxIds,
                }
            }

            return { type: 'api', url: nextUrl, heldTxIds }
        },
        staleTime: Infinity,
        // The first page is read from SQLite (the source of truth), so the
        // queryFn must run even while offline instead of pausing before the DB
        // read (TanStack's default networkMode: 'online'), which would strand
        // the history screen on skeletons. Later pages hit the network and are
        // guarded inside the queryFn (see the offline check above the API
        // branches) so an offline load-more resolves with a terminal page
        // rather than rejecting.
        networkMode: 'always',
        retry: shouldRetryHistoryRead,
        retryDelay: historyReadRetryDelay,
        enabled: isEnabled && !!accountAddress,
    })

    // A fresh array identity here would break every downstream `useMemo` keyed
    // on `transactions` — notably the date grouping in `useAccountHistory` and
    // `useAssetTransactionList`, which would then re-sort and re-format every
    // loaded page on each render.
    const transactions = useMemo(() => {
        const loaded =
            query.data?.pages.flatMap(page => page.transactions) ?? []
        const heldTxIds = new Set(
            loaded.filter(tx => !isPending(tx)).map(tx => tx.id),
        )
        // An API page can hold a row newer than cached ones already listed.
        return [
            ...loaded.filter(tx => isPending(tx) && !heldTxIds.has(tx.id)),
            ...loaded
                .filter(tx => !isPending(tx))
                .sort((a, b) => b.roundTime - a.roundTime),
        ]
    }, [query.data])
    const hasConfirmed = transactions.some(tx => !isPending(tx))

    // The first page reads SQLite, which is legitimately empty until the
    // initial sync writes this account's history — and an empty list (or one
    // short pending row) never fires `onEndReached`, so nothing would ask for the API page. Bridge that
    // one gap here; without it a fresh account sat on "no transactions" until
    // the user navigated away and back. Latched so a genuinely empty history
    // settles after a single API confirmation instead of retrying forever.
    //
    // The latch is per query, not per mount: switching account or changing a
    // filter under a mounted consumer swaps the query key, and a bare boolean
    // ref would stay latched. The new empty query would then never get its one
    // confirmation fetch, leaving `hasNextPage: true` with no rows to fire
    // `onEndReached` — consumers read that as still-loading and sit on the
    // skeleton forever. Keyed off the query key's own hash so the latch cannot
    // drift from the key as filters are added.
    const { isFetched, isFetching, hasNextPage, fetchNextPage } = query
    const queryHash = hashKey(queryKey)
    const bridgedQueryHash = useRef<Nullable<string>>(null)
    useEffect(() => {
        if (bridgedQueryHash.current === queryHash) return
        if (!isFetched || isFetching) return
        if (hasConfirmed || !hasNextPage) return

        bridgedQueryHash.current = queryHash
        void fetchNextPage()
    }, [
        queryHash,
        isFetched,
        isFetching,
        hasNextPage,
        hasConfirmed,
        fetchNextPage,
    ])

    // A read-ahead that stopped at its cap leaves a page with no row of its own,
    // and a list that didn't grow never asks for the next page.
    const lastPage = query.data?.pages.at(-1)
    const isReadAheadCapped =
        !!lastPage &&
        lastPage.transactions.length === 0 &&
        lastPage.pagination.totalFetched > 0
    const { isError } = query
    useEffect(() => {
        if (!isReadAheadCapped || !hasNextPage || isFetching || isError) return
        void fetchNextPage()
    }, [isReadAheadCapped, hasNextPage, isFetching, isError, fetchNextPage])

    return {
        transactions,
        isLoading: query.isLoading,
        isFetched: query.isFetched,
        isFetching: query.isFetching,
        isFetchingNextPage: query.isFetchingNextPage,
        isError: query.isError,
        isPaused: query.isPaused,
        error: query.error,
        hasNextPage: query.hasNextPage ?? false,
        fetchNextPage: () => void query.fetchNextPage(),
        refetch: () => void query.refetch(),
    }
}
