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

import { useCallback, useMemo, useRef } from 'react'
import type { Decimal } from 'decimal.js'
import { hashKey, useQueries, type UseQueryResult } from '@tanstack/react-query'
import type {
    ChainId,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useChainCapabilityCheck } from '@perawallet/wallet-core-chain-shared'
import { useHistoricUsdToPreferred } from '@perawallet/wallet-core-currencies'
import {
    isChainRefusedError,
    isIntegrityRequiredError,
    type HistoryPeriod,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { AccountHoldingSource } from '../db'
import type { AccountAddress, PortfolioValueHistoryItem } from '../models'
import {
    fetchPortfolioHistory,
    type PortfolioHistoryPoint,
} from '../chain-adapter'
import { sumPortfolioHistories, withCurrentValue } from '../portfolio-history'
import { getAccountBalancesHistoryQueryKey } from './querykeys'

export type UsePortfolioHistoryQueryResult = {
    data: PortfolioValueHistoryItem[]
    isPending: boolean
    /** A chain failed with no points to fall back on, and stays failed while it is asked again; a failed refresh of one that still has points doesn't count. */
    isError: boolean
    /** A chain that holds its error is being read again: `isError` stays true through it, so this is the only sign that a Retry went out. */
    isRetrying: boolean
    isPaused: boolean
    error: Nullable<Error>
    /** True when a source's chain has no portfolio history and no other chain has points to plot beside it. */
    isUnavailableOnNetwork: boolean
    /** Chains whose network serves no history while another chain's loaded: `data` plots the rest without them. */
    excludedChainIds: ChainId[]
    /** Chains whose history failed to load while another chain's loaded: `data` plots the rest without them until `refetchFailed` brings them back. */
    failedChainIds: ChainId[]
    /** A chain in `failedChainIds` is being read again; `isRetrying` doesn't cover it, since the chart leaves it out. */
    isRetryingFailed: boolean
    /** A chain is excluded or failed: `data` falls short of the total of every source. */
    isPartial: boolean
    refetch: () => void
    /** Asks again for the chains in `failedChainIds` only. */
    refetchFailed: () => void
}

const EMPTY_CHAIN_IDS: ChainId[] = []

type ScopeGroup = { scope: ChainScope; addresses: AccountAddress[] }

// TanStack clears a no-data query's error when it refetches, so
// `errorUpdateCount` is what keeps a chain being asked again marked as failed.
const hasFailedWithoutData = (
    result: UseQueryResult<Nullable<PortfolioHistoryPoint[]>>,
): boolean =>
    result.data === undefined && (result.isError || result.errorUpdateCount > 0)

const groupByScope = (sources: AccountHoldingSource[]): ScopeGroup[] => {
    const groups = new Map<string, ScopeGroup>()
    for (const { address, scope } of sources) {
        const key = `${scope.chainId}::${scope.networkId}`
        const group = groups.get(key)
        if (group) group.addresses.push(address)
        else groups.set(key, { scope, addresses: [address] })
    }
    return [...groups.values()]
}

/**
 * The summed fiat history of every source, one request per scope.
 * `currentValue` is the total shown beside the chart, in the preferred
 * currency: the series ends on it, stamped now.
 */
export const usePortfolioHistoryQuery = (
    sources: AccountHoldingSource[],
    period: HistoryPeriod,
    currencyScope: ChainScope,
    enabled = true,
    currentValue: Nullable<Decimal> = null,
): UsePortfolioHistoryQueryResult => {
    const check = useChainCapabilityCheck()
    const groups = useMemo(() => groupByScope(sources), [sources])
    const offFlags = groups.map(
        ({ scope }) =>
            !check({
                chain: { chainId: scope.chainId, capability: 'balanceHistory' },
            }),
    )
    const offKey = offFlags.join()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- offKey re-runs the memo: check is a new function every render
    const isOff = useMemo(() => offFlags, [offKey])
    const { usdToPreferredAt, isPending: isRatesPending } =
        useHistoricUsdToPreferred(
            currencyScope,
            period,
            enabled && isOff.some(off => !off),
        )

    const queryKeys = useMemo(
        () =>
            groups.map(({ scope, addresses }) =>
                getAccountBalancesHistoryQueryKey(addresses, period, scope),
            ),
        [groups, period],
    )
    const queryHashes = useMemo(() => queryKeys.map(hashKey), [queryKeys])
    const lastErrors = useRef(new Map<string, Error>())

    const combine = useCallback(
        (results: UseQueryResult<Nullable<PortfolioHistoryPoint[]>>[]) => {
            // The error of a chain with no points, kept through the retry that
            // makes TanStack clear it, so a block or a failure doesn't blink off
            // each time the chain is asked again.
            const failures = results.map((result, index) => {
                const hash = queryHashes[index] ?? ''
                if (result.isError && result.data === undefined) {
                    lastErrors.current.set(hash, result.error)
                }
                const hasFailed = hasFailedWithoutData(result)
                if (!hasFailed) return { hasFailed, error: null }
                const error = result.isError
                    ? result.error
                    : (lastErrors.current.get(hash) ?? null)
                return { hasFailed, error }
            })
            // A chain whose history failed or isn't served is left out while
            // another plots. An integrity block still fails the chart: the
            // user has to resolve it.
            const failed = failures.map(
                ({ hasFailed, error }) =>
                    hasFailed && !isIntegrityRequiredError(error),
            )
            const holdsError = failures.map(
                ({ hasFailed, error }) => hasFailed && error !== null,
            )
            const isUnserved = results.map(
                (result, index) =>
                    isOff[index] === true || result.data === null,
            )
            const isLeftOut = results.map(
                (_, index) => failed[index] === true || isUnserved[index],
            )
            const isPartial =
                isLeftOut.some(Boolean) &&
                results.some(
                    (result, index) =>
                        !isLeftOut[index] &&
                        (result.isPending || (result.data?.length ?? 0) > 0),
                )
            const countedIndexes = results.flatMap((_, index) =>
                isPartial && isLeftOut[index] ? [] : [index],
            )
            const counted = countedIndexes.map(index => results[index]!)
            const chainIdsWhere = (flags: boolean[]): ChainId[] =>
                isPartial
                    ? [
                          ...new Set(
                              groups
                                  .filter((_, index) => flags[index])
                                  .map(({ scope }) => scope.chainId),
                          ),
                      ]
                    : EMPTY_CHAIN_IDS
            // Which chain fails a read changes from one period to the next,
            // so a failure is named apart from a network that serves no history.
            const isFailedOnly = failed.map(
                (isFailed, index) => isFailed && !isUnserved[index],
            )
            const failedChainIds = chainIdsWhere(isFailedOnly)
            const excludedChainIds = chainIdsWhere(isUnserved)
            return {
                hasSourceMissing: countedIndexes.some(
                    index => isUnserved[index],
                ),
                // The sum skips empty series, so a chain still loading or
                // failed must not reach it as one, or the chart would plot
                // the rest alone.
                data: (counted.some(result => result.data === undefined)
                    ? []
                    : sumPortfolioHistories(
                          counted.map(result => result.data ?? []),
                      )
                ).map(({ timestamp, usdValue }) => {
                    const datetime = new Date(timestamp)
                    return {
                        datetime,
                        preferredValue: usdToPreferredAt(usdValue, datetime),
                    }
                }),
                excludedChainIds,
                failedChainIds,
                // A chain that holds its error is being asked again, not
                // loading for the first time.
                isPending: countedIndexes.some(
                    index => results[index]?.isPending && !holdsError[index],
                ),
                isError: countedIndexes.some(index => holdsError[index]),
                isRetrying: countedIndexes.some(
                    index => holdsError[index] && results[index]?.isFetching,
                ),
                isRetryingFailed: results.some(
                    (result, index) => isFailedOnly[index] && result.isFetching,
                ),
                isPaused: counted.some(result => result.isPaused),
                error:
                    failures[
                        countedIndexes.find(index => holdsError[index]) ?? -1
                    ]?.error ?? null,
                // The observer's refetch() ignores `enabled` and would still
                // fire the doomed request on a chain without history.
                refetchServed: () => {
                    results.forEach((result, index) => {
                        if (!isOff[index]) void result.refetch()
                    })
                },
                refetchFailed: () => {
                    results.forEach((result, index) => {
                        if (isFailedOnly[index]) void result.refetch()
                    })
                },
            }
        },
        [usdToPreferredAt, groups, queryHashes, isOff],
    )

    const combined = useQueries({
        queries: groups.map(({ scope, addresses }, index) => ({
            queryKey: queryKeys[index],
            // Callers gate this on what they render: it hits a slow network
            // endpoint.
            enabled: enabled && !isOff[index],
            // A chain the backend hasn't switched on has no priced value in
            // the total either, so it adds nothing rather than failing.
            queryFn: ({ signal }): Promise<Nullable<PortfolioHistoryPoint[]>> =>
                fetchPortfolioHistory(addresses, period, scope, signal).catch(
                    (error: unknown) => {
                        if (isChainRefusedError(error)) return []
                        throw error
                    },
                ),
        })),
        combine,
    })

    const isUnavailableOnNetwork = combined.hasSourceMissing
    const excludedChainIds = isUnavailableOnNetwork
        ? EMPTY_CHAIN_IDS
        : combined.excludedChainIds
    const failedChainIds = isUnavailableOnNetwork
        ? EMPTY_CHAIN_IDS
        : combined.failedChainIds
    const isPartial = excludedChainIds.length > 0 || failedChainIds.length > 0

    // The total counts a chain the chart leaves out, so ending a partial line
    // on it would draw a jump that never happened.
    const data = useMemo(
        () =>
            isUnavailableOnNetwork
                ? []
                : withCurrentValue(
                      combined.data,
                      isPartial ? null : currentValue,
                      new Date(),
                  ),
        [isUnavailableOnNetwork, combined.data, isPartial, currentValue],
    )

    return {
        // A disabled query keeps its cached (and persisted) points; the chart
        // draws data ahead of the unavailable state, so a kill switch must drop them.
        data,
        // TanStack reports a disabled query with no data as pending; it's idle, not loading.
        isPending:
            !enabled || isUnavailableOnNetwork || groups.length === 0
                ? false
                : combined.isPending || isRatesPending,
        isError: combined.isError,
        isRetrying: combined.isRetrying,
        isPaused: combined.isPaused,
        error: combined.error,
        isUnavailableOnNetwork,
        excludedChainIds,
        failedChainIds,
        isRetryingFailed:
            failedChainIds.length > 0 && combined.isRetryingFailed,
        isPartial,
        refetch: combined.refetchServed,
        refetchFailed: combined.refetchFailed,
    }
}
