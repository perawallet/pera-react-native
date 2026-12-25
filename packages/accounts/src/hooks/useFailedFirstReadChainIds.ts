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

import { useMemo } from 'react'
import {
    toScopeKey,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import type { AccountHoldingSource } from '../db'
import { useHoldingsRefreshStore } from '../store/holdingsRefresh'

export const holdingSourceKeyOf = ({
    scope,
    address,
}: AccountHoldingSource): string => `${toScopeKey(scope)}|${address}`
const LIST_SEPARATOR = '\n'

/**
 * `holdingSourceKeyOf` of each source whose first read failed, so its native
 * zero is the seeded placeholder. One read but with holdings unrefreshed has a
 * real balance, and one never read would blank a total for good: both stay out.
 * A chain-state entry proves no read, as a recorded authority fills one too.
 */
export const useFailedFirstReadKeys = (
    sources: readonly AccountHoldingSource[],
): ReadonlySet<string> => {
    // A string, so the set keeps its identity until a read changes.
    const failed = useHoldingsRefreshStore(state =>
        sources
            .filter(
                ({ scope, address }) =>
                    state.firstReadFailed[toScopeKey(scope)]?.[address] ===
                    true,
            )
            .map(holdingSourceKeyOf)
            .join(LIST_SEPARATOR),
    )

    return useMemo(
        () => new Set(failed === '' ? [] : failed.split(LIST_SEPARATOR)),
        [failed],
    )
}

/** Chains of `sources` with a failed first read; see `useFailedFirstReadKeys`. */
export const useFailedFirstReadChainIds = (
    sources: readonly AccountHoldingSource[],
): ReadonlySet<ChainId> => {
    const failedKeys = useFailedFirstReadKeys(sources)

    return useMemo(
        () =>
            new Set(
                sources
                    .filter(source =>
                        failedKeys.has(holdingSourceKeyOf(source)),
                    )
                    .map(({ scope }) => scope.chainId),
            ),
        [sources, failedKeys],
    )
}
