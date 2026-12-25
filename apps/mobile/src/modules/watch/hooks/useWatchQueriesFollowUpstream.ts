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

import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { Optional } from '@perawallet/wallet-core-shared'

// What the watch reads is derived from these: holdings, favorites and prices
// live under `assets`, balances and collectibles under `accounts`.
const UPSTREAM_PREFIXES = new Set(['accounts', 'assets'])

// A sync lands many updates in a burst; one re-read after it is enough.
const INVALIDATE_INTERVAL_MS = 1000

/**
 * The watch queries read SQLite directly, so nothing else tells them the rows
 * moved. Re-reads them when a query they derive from lands new data.
 */
export const useWatchQueriesFollowUpstream = (): void => {
    const queryClient = useQueryClient()

    useEffect(() => {
        let timer: Optional<ReturnType<typeof setTimeout>>
        // Only upstream prefixes pass, so the watch's own refetches, which
        // also succeed, can't loop back here.
        const unsubscribe = queryClient.getQueryCache().subscribe(event => {
            if (event.type !== 'updated' || event.action.type !== 'success') {
                return
            }
            if (!UPSTREAM_PREFIXES.has(String(event.query.queryKey[0]))) return
            if (timer !== undefined) return
            timer = setTimeout(() => {
                timer = undefined
                void queryClient.invalidateQueries({ queryKey: ['watch'] })
            }, INVALIDATE_INTERVAL_MS)
        })
        return () => {
            unsubscribe()
            clearTimeout(timer)
        }
    }, [queryClient])
}
