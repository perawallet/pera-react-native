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

import { useCallback, useRef } from 'react'
import type { UseInfiniteQueryResult } from '@tanstack/react-query'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { isInvalidCursorError } from '../utils/routerErrors'

/**
 * Pages a history list on, and reads it again from the start when the router
 * refuses its cursor. A second refusal in a row, with no page loaded in
 * between, stands as the query's error. `listKey` names the list the query
 * reads, so a refusal on one never counts against another.
 */
export const useNextPageOrRestart = (
    {
        fetchNextPage,
        refetch,
    }: Pick<UseInfiniteQueryResult, 'fetchNextPage' | 'refetch'>,
    listKey: string,
): (() => Promise<void>) => {
    const restartingKey = useRef<Nullable<string>>(null)
    const restartedKey = useRef<Nullable<string>>(null)

    return useCallback(async () => {
        // Paging on would cancel the restart and send the refused cursor again.
        if (restartingKey.current === listKey) return
        const { error } = await fetchNextPage()
        if (restartingKey.current === listKey) return
        if (!isInvalidCursorError(error)) {
            if (!error) restartedKey.current = null
            return
        }
        if (restartedKey.current === listKey) {
            restartedKey.current = null
            return
        }
        restartedKey.current = listKey
        restartingKey.current = listKey
        await refetch()
        if (restartingKey.current === listKey) restartingKey.current = null
    }, [fetchNextPage, refetch, listKey])
}
