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

import { useQuery } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { sendFlowFeatureFor, type AssetInboxRequest } from '../chain-adapter'
import { getAssetInboxRequestsQueryKey } from './querykeys'

export type UseAssetInboxRequestsQueryResult = {
    data: AssetInboxRequest[]
    isPending: boolean
    /** Waiting for a connection. */
    isPaused: boolean
    isError: boolean
    error: Nullable<Error>
    /** True when the chain's active network has no inbox backend: this can never succeed here. */
    isUnavailableOnNetwork: boolean
    refetch: () => void
}

export const useAssetInboxRequestsQuery = (
    scope: ChainScope,
    address: Nullable<string>,
): UseAssetInboxRequestsQueryResult => {
    const isUnavailableOnNetwork = !useChainCapability(
        scope.chainId,
        'assetInbox',
    )

    const isEnabled = !!address && !isUnavailableOnNetwork

    const query = useQuery({
        queryKey: getAssetInboxRequestsQueryKey(address ?? '', scope),
        queryFn: (): Promise<AssetInboxRequest[]> =>
            sendFlowFeatureFor(scope, 'assetInbox').fetchRequests({
                scope,
                address: address!,
            }),
        enabled: isEnabled,
    })

    return {
        data: query.data ?? [],
        isPending: isEnabled && !query.isPaused && query.isPending,
        isPaused: query.isPaused,
        isError: query.isError,
        error: query.error,
        isUnavailableOnNetwork,
        // A manual refetch ignores `enabled`.
        refetch: () => {
            if (isEnabled) void query.refetch()
        },
    }
}
