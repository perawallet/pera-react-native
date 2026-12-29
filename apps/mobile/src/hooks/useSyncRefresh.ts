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

import { useCallback, useState } from 'react'
import {
    getSyncService,
    type RefreshSource,
} from '@perawallet/wallet-core-background'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useIsMounted } from '@hooks/useIsMounted'

type UseSyncRefreshParams = {
    addresses: string[]
    /** The addresses' own chain: refresh syncs and invalidates within it. */
    scope: ChainScope
}

export type UseSyncRefreshResult = {
    isRefreshing: boolean
    refresh: () => void
}

// Module-level, not per-hook: the account tabs all stay mounted, so a pull on
// one must join the refresh another already started rather than duplicate it —
// or, worse, be dropped by a guard another instance still holds.
const inFlightRefreshes = new Map<string, Promise<void>>()

const buildRefreshKey = (addresses: string[], scope: ChainScope) =>
    `${toScopeKey(scope)}:${[...addresses].sort().join(',')}`

const refreshOnce = async (
    key: string,
    start: () => Promise<void>,
): Promise<void> => {
    const pending = inFlightRefreshes.get(key)
    if (pending) return pending
    // The sync service owns the invalidation fan-out; a second call here would
    // re-fire it un-debounced for no new data.
    const work = (async () => start())()
    inFlightRefreshes.set(key, work)
    try {
        await work
    } finally {
        inFlightRefreshes.delete(key)
    }
}

const useRefreshRunner = (run: () => Promise<void>): UseSyncRefreshResult => {
    const isMounted = useIsMounted()
    const [isRefreshing, setIsRefreshing] = useState(false)

    const refresh = useCallback(() => {
        setIsRefreshing(true)
        void (async () => {
            try {
                await run()
            } catch {
                // Chiefly getSyncService() before init, but a pull gesture must
                // never surface a crash — the periodic tick is the safety net.
            } finally {
                if (isMounted()) setIsRefreshing(false)
            }
        })()
    }, [isMounted, run])

    return { isRefreshing, refresh }
}

/**
 * Pull-to-refresh for DB-first screens. Their queries hold
 * `staleTime: Infinity` over SQLite, so `refetch()` only re-reads the same
 * local rows — only the sync service pulls fresh chain state, persists it,
 * and then invalidates.
 *
 * No connectivity gate here: PWRefreshControl short-circuits offline pulls
 * (pulsing the offline banner) before `onRefresh` ever fires.
 */
export const useSyncRefresh = ({
    addresses,
    scope,
}: UseSyncRefreshParams): UseSyncRefreshResult =>
    useRefreshRunner(
        useCallback(
            () =>
                refreshOnce(buildRefreshKey(addresses, scope), () =>
                    getSyncService().refreshAccounts(addresses, scope, {
                        isPull: true,
                    }),
                ),
            [addresses, scope],
        ),
    )

/**
 * `useSyncRefresh` over every network a screen shows, in one pull.
 * `isUserRefresh` skips the backend's caches, whose forced reads have a small
 * budget of their own: only a screen showing NFTs asks for it.
 */
export const useSyncRefreshAll = (
    sources: readonly RefreshSource[],
    { isUserRefresh = false }: { isUserRefresh?: boolean } = {},
): UseSyncRefreshResult =>
    useRefreshRunner(
        useCallback(
            () =>
                refreshOnce(
                    sources
                        .map(({ addresses, scope }) =>
                            buildRefreshKey(addresses, scope),
                        )
                        .sort()
                        .join('|') + (isUserRefresh ? ':forced' : ''),
                    () =>
                        getSyncService().refreshSources(sources, {
                            isUserRefresh,
                            isPull: true,
                        }),
                ),
            [sources, isUserRefresh],
        ),
    )
