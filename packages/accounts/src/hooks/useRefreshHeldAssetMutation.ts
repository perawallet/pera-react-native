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

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import {
    fetchAndPersistAssets,
    invalidateAssetQueries,
} from '@perawallet/wallet-core-assets'
import { invalidateAccountQueriesForAddresses } from './querykeys'

type RefreshHeldAssetVariables = {
    accountAddress: string
    scope: ChainScope
    assetId: string
}

export type UseRefreshHeldAssetMutationResult = {
    refreshHeldAsset: (variables: RefreshHeldAssetVariables) => void
    isRefreshing: boolean
}

/**
 * Fetches a held asset's details. An account refresh alone leaves them missing
 * when the holding is already stored: it only fetches them for a new holding.
 */
export const useRefreshHeldAssetMutation =
    (): UseRefreshHeldAssetMutationResult => {
        const queryClient = useQueryClient()
        const { mutate, isPending } = useMutation({
            // Fail offline rather than stay pending until a connection returns.
            networkMode: 'always',
            throwOnError: false,
            mutationFn: ({ scope, assetId }: RefreshHeldAssetVariables) =>
                fetchAndPersistAssets([assetId], scope, { isOnDemand: true }),
            onSuccess: (_data, { accountAddress }) => {
                invalidateAssetQueries(queryClient)
                // Balances scale by the asset's decimals, so they change too.
                invalidateAccountQueriesForAddresses(queryClient, [
                    accountAddress,
                ])
            },
        })
        return { refreshHeldAsset: mutate, isRefreshing: isPending }
    }
