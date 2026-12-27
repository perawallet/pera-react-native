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

import { useCallback, useMemo, useState } from 'react'
import {
    onlineManager,
    skipToken,
    useInfiniteQuery,
} from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    isNotFoundError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    isAccountNotOnDeviceError,
    isInvalidCursorError,
    useNextPageOrRestart,
} from '@perawallet/wallet-core-swaps'

import { fundFunnel } from '../analytics'
import { getRampHistory, type RampHistoryPage } from '../api'
import type { OnrampStatus, RampHistoryItem } from '../models'
import { onrampQueryKeys } from './querykeys'

// While orders settle the list polls every 10s; on a 404 (the backend has not
// yet materialised a history record for this device/account) or an account
// the device's registration doesn't hold yet, it backs off to 60s to avoid
// hammering an endpoint that is expected to refuse.
const POLL_INTERVAL_MS = 10_000
const NOT_FOUND_POLL_INTERVAL_MS = 60_000

// Exported so the backoff decision is directly unit-testable without having
// to drive a full TanStack Query refetch cycle through the hook.
export const getRampHistoryRefetchIntervalMs = (
    error: unknown,
    isActive: boolean,
): number | false => {
    if (!isActive) return false
    return isNotFoundError(error) || isAccountNotOnDeviceError(error)
        ? NOT_FOUND_POLL_INTERVAL_MS
        : POLL_INTERVAL_MS
}

export type UseRampHistoryInfiniteQueryParams = {
    scope: Nullable<ChainScope>
    deviceId: string
    accountAddress: string
    /** Filters the loaded items: the router's history has no status filter. */
    status?: OnrampStatus
    /**
     * When false, the query stops polling (it stays enabled, so cached data
     * still shows). Use it to poll only while the History tab is visible.
     * Defaults to true.
     */
    isActive?: boolean
}

export type UseRampHistoryInfiniteQueryResult = {
    items: RampHistoryItem[]
    isLoading: boolean
    isFetchingNextPage: boolean
    isError: boolean
    /** Waiting for a connection. */
    isPaused: boolean
    /** The router doesn't hold this account on this device, so it has no history to give. */
    isAccountNotOnDevice: boolean
    error: Nullable<Error>
    hasNextPage: boolean
    fetchNextPage: () => void
    refetch: () => void
}

export const useRampHistoryInfiniteQuery = ({
    scope,
    deviceId,
    accountAddress,
    status,
    isActive = true,
}: UseRampHistoryInfiniteQueryParams): UseRampHistoryInfiniteQueryResult => {
    const isEnabled = Boolean(deviceId && accountAddress)
    const query = useInfiniteQuery({
        queryKey: onrampQueryKeys.history(deviceId, accountAddress, scope),
        queryFn:
            scope === null
                ? skipToken
                : async ({ pageParam }: { pageParam: Optional<string> }) => {
                      const page = await getRampHistory(
                          { deviceId, accountAddress, cursor: pageParam },
                          scope,
                      )
                      for (const { id, status: orderStatus } of page.results) {
                          fundFunnel.orderStatusRead(id, orderStatus)
                      }
                      return page
                  },
        initialPageParam: undefined as Optional<string>,
        getNextPageParam: (lastPage: RampHistoryPage) =>
            lastPage.cursor ?? undefined,
        enabled: isEnabled,
        refetchInterval: currentQuery =>
            getRampHistoryRefetchIntervalMs(currentQuery.state.error, isActive),
    })

    const loadNextPage = useNextPageOrRestart(
        query,
        `${deviceId}|${accountAddress}`,
    )
    const fetchNextPage = useCallback(() => void loadNextPage(), [loadNextPage])

    const { refetch: readAgain } = query
    const [isRetrying, setIsRetrying] = useState(false)
    const canRead = isEnabled && scope !== null
    // A manual refetch ignores `enabled`, and a skipToken query rejects it.
    // Paused, a list with nothing loaded would drop its error and read as empty.
    const refetch = useCallback(() => {
        if (!canRead || !onlineManager.isOnline()) return
        setIsRetrying(true)
        void readAgain().then(() => setIsRetrying(false))
    }, [canRead, readAgain])

    // A failed list being read again on purpose; the poll keeps the error up.
    const isReadingAgain =
        query.isRefetching &&
        query.isError &&
        (isRetrying || isInvalidCursorError(query.error))

    // Stable identity while pages are unchanged — consumers feed this to lists.
    const items = useMemo(() => {
        const all = query.data?.pages.flatMap(page => page.results) ?? []
        return status === undefined
            ? all
            : all.filter(item => item.status === status)
    }, [query.data, status])

    return {
        items,
        isLoading: query.isLoading || isReadingAgain,
        isFetchingNextPage: query.isFetchingNextPage,
        isError: query.isError && !isReadingAgain,
        isPaused: query.isPaused,
        isAccountNotOnDevice: isAccountNotOnDeviceError(query.error),
        error: isReadingAgain ? null : query.error,
        hasNextPage: query.hasNextPage ?? false,
        fetchNextPage,
        refetch,
    }
}
