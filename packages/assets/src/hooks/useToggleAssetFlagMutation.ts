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

import { useCallback } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import type {
    ChainCapability,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import {
    logger,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getAssetDetailsQueryKey,
    getRemoteAssetDetailsQueryKey,
    invalidateAssetQueries,
} from './querykeys'
import type { ToggleStatusResponse } from '../api/settings/endpoints'
import { updateAssetPeraMetadata } from '../db'
import { DEFAULT_ASSET_METADATA, type PeraAsset } from '../models/assets'

type AssetFlagField = 'isFavorited' | 'isPriceAlertEnabled'

export type ToggleAssetFlagParams = {
    assetID: string
    deviceId: string
    enabled: boolean
}

// TanStack swaps a pending mutation's options on every render, so the scope
// travels in the variables to keep one toggle on a single scope.
type ToggleAssetFlagVariables = ToggleAssetFlagParams & {
    scope: ChainScope
}

type ToggleAssetFlagContext = {
    previousData: Optional<PeraAsset>
    previousRemoteData: Optional<PeraAsset>
    previousValue: boolean
}

export type ToggleAssetFlagResult = {
    toggle: (params: ToggleAssetFlagParams) => void
    /** Settles with the request; rejects on error, once the rollback is done. */
    toggleAsync: (params: ToggleAssetFlagParams) => Promise<void>
    isLoading: boolean
    isError: boolean
    error: Nullable<Error>
    isSuccess: boolean
    /** True when the scope's chain lacks the flag's capability, so this can never succeed. */
    isUnavailableOnNetwork: boolean
}

type UseToggleAssetFlagMutationOptions = {
    scope: ChainScope
    field: AssetFlagField
    capability: ChainCapability
    request: (
        variables: ToggleAssetFlagVariables,
    ) => Promise<ToggleStatusResponse>
    /** Hook name the failure log reports as its source. */
    source: string
    failureMessage: string
    /** Fired after the local metadata write, on both the optimistic path and the rollback. */
    onLocalWrite?: () => void
}

export const useToggleAssetFlagMutation = ({
    scope,
    field,
    capability,
    request,
    source,
    failureMessage,
    onLocalWrite,
}: UseToggleAssetFlagMutationOptions): ToggleAssetFlagResult => {
    const queryClient = useQueryClient()
    const isUnavailableOnNetwork = !useChainCapability(
        scope.chainId,
        capability,
    )

    const mutation = useMutation<
        ToggleStatusResponse,
        Error,
        ToggleAssetFlagVariables,
        ToggleAssetFlagContext
    >({
        mutationFn: variables => request(variables),
        throwOnError: false,
        // Persist to the DB *before* invalidating: list views (useAssetsQuery)
        // and any other asset queries refetch from the DB on invalidation, so
        // the DB must already hold the new value or the refetch will clobber
        // the optimistic state.
        onMutate: async variables => {
            const { scope } = variables
            const queryKey = getAssetDetailsQueryKey(variables.assetID, scope)
            const remoteQueryKey = getRemoteAssetDetailsQueryKey(
                variables.assetID,
                scope,
            )
            await queryClient.cancelQueries({ queryKey })
            await queryClient.cancelQueries({ queryKey: remoteQueryKey })

            const previousData = queryClient.getQueryData<PeraAsset>(queryKey)
            const previousRemoteData =
                queryClient.getQueryData<PeraAsset>(remoteQueryKey)
            const previousValue =
                (previousData ?? previousRemoteData)?.peraMetadata?.[field] ??
                false

            await updateAssetPeraMetadata({
                assetId: variables.assetID,
                scope,
                updates: { [field]: variables.enabled },
            })

            const patch = (data: PeraAsset): PeraAsset => ({
                ...data,
                peraMetadata: {
                    ...DEFAULT_ASSET_METADATA,
                    ...data.peraMetadata,
                    [field]: variables.enabled,
                },
            })
            if (previousData) {
                queryClient.setQueryData<PeraAsset>(
                    queryKey,
                    patch(previousData),
                )
            }
            // The collectible screen observes the remote entry — patch it too
            // so its toggle is instant.
            if (previousRemoteData) {
                queryClient.setQueryData<PeraAsset>(
                    remoteQueryKey,
                    patch(previousRemoteData),
                )
            }

            invalidateAssetQueries(queryClient)
            onLocalWrite?.()

            return {
                previousData,
                previousRemoteData,
                previousValue,
            }
        },
        onError: async (error, variables, context) => {
            if (context) {
                await updateAssetPeraMetadata({
                    assetId: variables.assetID,
                    scope: variables.scope,
                    updates: { [field]: context.previousValue },
                })
                if (context.previousData) {
                    queryClient.setQueryData(
                        getAssetDetailsQueryKey(
                            variables.assetID,
                            variables.scope,
                        ),
                        context.previousData,
                    )
                }
                if (context.previousRemoteData) {
                    queryClient.setQueryData(
                        getRemoteAssetDetailsQueryKey(
                            variables.assetID,
                            variables.scope,
                        ),
                        context.previousRemoteData,
                    )
                }
                invalidateAssetQueries(queryClient)
                onLocalWrite?.()
            }
            logger.error(failureMessage, {
                source,
                error,
            })
        },
    })

    const { mutate, mutateAsync } = mutation
    const toggle = useCallback(
        (params: ToggleAssetFlagParams) => mutate({ ...params, scope }),
        [mutate, scope],
    )
    const toggleAsync = useCallback(
        async (params: ToggleAssetFlagParams) => {
            await mutateAsync({ ...params, scope })
        },
        [mutateAsync, scope],
    )

    return {
        toggle,
        toggleAsync,
        isLoading: mutation.isPending,
        isError: mutation.isError,
        error: mutation.error,
        isSuccess: mutation.isSuccess,
        isUnavailableOnNetwork,
    }
}
