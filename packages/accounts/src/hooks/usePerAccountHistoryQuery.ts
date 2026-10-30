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

import { useQueries, type UseQueryResult } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import type { HistoryPeriod, Nullable } from '@perawallet/wallet-core-shared'
import type { AccountAddress } from '../models'
import {
    fetchPortfolioHistory,
    type PortfolioHistoryPoint,
} from '../chain-adapter'
import { getAccountBalancesHistoryQueryKey } from './querykeys'

export type UsePerAccountHistoryQueryResult = {
    /** One entry per address, in order; null until loaded or where the network has no history. */
    histories: Nullable<PortfolioHistoryPoint[]>[]
}

// Module-level so useQueries keeps the combined array's identity while no
// account's data changes.
const combineHistories = (
    results: UseQueryResult<Nullable<PortfolioHistoryPoint[]>>[],
): Nullable<PortfolioHistoryPoint[]>[] =>
    results.map(result => result.data ?? null)

/**
 * `useAccountBalancesHistoryQuery` per address rather than summed: the history
 * endpoint totals every address it is given. Shares that hook's cache entry
 * for a single address. Values stay in USD.
 */
export const usePerAccountHistoryQuery = (
    addresses: readonly AccountAddress[],
    period: HistoryPeriod,
    scope: ChainScope,
    enabled = true,
): UsePerAccountHistoryQueryResult => {
    const isCapabilityOff = !useChainCapability(scope.chainId, 'balanceHistory')
    const histories = useQueries({
        queries: addresses.map(address => ({
            queryKey: getAccountBalancesHistoryQueryKey(
                [address],
                period,
                scope,
            ),
            queryFn: (): Promise<Nullable<PortfolioHistoryPoint[]>> =>
                fetchPortfolioHistory([address], period, scope),
            enabled: enabled && !isCapabilityOff,
        })),
        combine: combineHistories,
    })
    return { histories }
}
