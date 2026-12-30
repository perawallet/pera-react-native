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

import { useQueries } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useChainCapabilityCheck } from '@perawallet/wallet-core-chain-shared'
import type { Optional } from '@perawallet/wallet-core-shared'
import { nameSearchQueryOptions } from './nameSearchQuery'
import { isSameName } from '../chain-adapter'
import type { NameSearchResult } from '../models'

export type UseNameResolutionQueryResult = {
    data: Optional<NameSearchResult>
    isLoading: boolean
    /** The scope `data` was searched on. */
    scope: Optional<ChainScope>
    /** No result for the asked name, and a search failed or is paused offline. */
    isError: boolean
    /** Searches again where a search failed. */
    retry: () => void
}

/**
 * Searches `name` on each scope with the `nameService` capability and returns
 * the result for that very name from any of them. A search is not limited to
 * the name asked for, so without one it returns the first result there is.
 */
export const useNameResolutionQuery = (
    scopes: readonly ChainScope[],
    name: string,
    options?: { enabled?: boolean },
): UseNameResolutionQueryResult => {
    const check = useChainCapabilityCheck()
    const normalizedName = name.toLowerCase()
    const isEnabled = (options?.enabled ?? true) && normalizedName.length > 0

    const results = useQueries({
        queries: scopes.map(scope => ({
            ...nameSearchQueryOptions(scope, normalizedName),
            enabled:
                isEnabled &&
                check({
                    chain: {
                        chainId: scope.chainId,
                        capability: 'nameService',
                    },
                }),
        })),
    })

    const matches = scopes.flatMap((scope, index) =>
        (results[index].data ?? []).map(data => ({ scope, data })),
    )
    const exactMatch = matches.find(({ scope, data }) =>
        isSameName(scope, data.name, name),
    )
    const match = exactMatch ?? matches.at(0)

    return {
        data: match?.data,
        scope: match?.scope,
        isLoading: results.some(query => query.isLoading),
        isError:
            isEnabled &&
            !exactMatch &&
            results.some(
                query => query.isError || query.fetchStatus === 'paused',
            ),
        retry: () => {
            for (const query of results) {
                if (query.isError) void query.refetch()
            }
        },
    }
}
