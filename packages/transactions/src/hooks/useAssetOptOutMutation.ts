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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useCallback } from 'react'
import { fetchOnChainAsset } from '@perawallet/wallet-core-assets'
import {
    deleteAssetHoldings,
    fetchOnChainAccountState,
    type AccountHoldingSnapshot,
} from '@perawallet/wallet-core-accounts'
import { SignRequestProposedError } from '@perawallet/wallet-core-signing'
import {
    CreatorCannotOptOutError,
    NonZeroBalanceError,
    PartialAssetOptOutError,
} from '../errors'
import { sendFlowChainAdapters, sendFlowFeatureFor } from '../chain-adapter'
import { useAssetHoldingMutation } from './useAssetHoldingMutation'

import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

type AssetOptOutParams = {
    sender: string
    assetId: string
    /** Creator address. If omitted, it will be fetched from the indexer. */
    creator?: string
    /** The fee the user approved in native base units. */
    maxFee?: bigint
}

type UseAssetOptOutMutationResult = {
    optOut: (
        params: AssetOptOutParams | AssetOptOutParams[],
    ) => Promise<{ txIds: string[] }>
    isLoading: boolean
    isError: boolean
    error: Nullable<Error>
}

type ResolvedOptOutParams = {
    sender: string
    assetId: string
    creator: string
    maxFee?: bigint
}

const SOURCE = {
    name: 'asset-opt-out',
    description: 'Opt out of an asset',
}

const resolveCreator = async (
    params: AssetOptOutParams,
    scope: ChainScope,
): Promise<ResolvedOptOutParams> => {
    if (params.creator) {
        return params as ResolvedOptOutParams
    }
    const asset = await fetchOnChainAsset(params.assetId, scope)
    return {
        ...params,
        creator: asset.creator.address,
    }
}

// Hard validation only — throws on caller errors that must surface.
// Whether a txn is actually needed (skip when the asset is already gone
// on-chain) is a separate decision the caller makes via the holding
// lookup; mixing both into one helper produced a confusing
// returns-or-throws contract.
const assertCanOptOut = (
    params: ResolvedOptOutParams,
    holding: Optional<AccountHoldingSnapshot>,
): void => {
    if (params.sender === params.creator) {
        throw new CreatorCannotOptOutError()
    }
    if (holding && !holding.amount.isZero()) {
        throw new NonZeroBalanceError()
    }
}

export const useAssetOptOutMutation = (
    scope: ChainScope,
): UseAssetOptOutMutationResult => {
    const { mutateAsync, isLoading, isError, error } = useAssetHoldingMutation<
        AssetOptOutParams[]
    >({
        scope,
        source: SOURCE,
        run: async (rawList, { assignFees, submit }) => {
            const paramsList = await Promise.all(
                rawList.map(p => resolveCreator(p, scope)),
            )

            const senders = [...new Set(paramsList.map(p => p.sender))]
            const holdingsBySender = new Map(
                await Promise.all(
                    senders.map(async sender => {
                        const { holdings } = await fetchOnChainAccountState(
                            sender,
                            scope,
                        )
                        return [sender, holdings] as const
                    }),
                ),
            )

            // Skip txn-building for assets the chain shows as already
            // gone (a prior opt-out already settled and the local UI
            // is stale) — submitting again would be rejected as
            // `duplicate_txn`. We still reconcile local state below.
            const toSubmit = paramsList.filter(p => {
                const holding = holdingsBySender
                    .get(p.sender)
                    ?.find(h => h.assetId === p.assetId)
                assertCanOptOut(p, holding)
                return holding !== undefined
            })

            const txIds: string[] = []
            const notRemoved = new Set(toSubmit)
            let failure: unknown
            if (toSubmit.length > 0) {
                const hasFeeApproval = toSubmit.some(
                    tx => tx.maxFee !== undefined,
                )
                const groups = await sendFlowFeatureFor(
                    scope,
                    'assetHolding',
                ).buildOptOutGroups({
                    scope,
                    optOuts: toSubmit.map(({ sender, assetId }) => ({
                        sender,
                        assetId,
                    })),
                    ...(hasFeeApproval ? { allowFeeReview: true } : {}),
                })
                const { transactionFee } = sendFlowChainAdapters.get(
                    scope.chainId,
                )
                // Groups arrive in `toSubmit` order, one transaction per entry.
                let firstIndex = 0
                for (const group of groups) {
                    const optOuts = toSubmit.slice(
                        firstIndex,
                        firstIndex + group.length,
                    )
                    firstIndex += group.length
                    try {
                        const unsignedTxs = await assignFees(group)
                        const reviewFee =
                            hasFeeApproval &&
                            unsignedTxs.some((tx, index) => {
                                const maxFee = optOuts[index]?.maxFee
                                return (
                                    maxFee === undefined ||
                                    transactionFee(tx).gt(maxFee.toString())
                                )
                            })
                        const result = await submit(unsignedTxs, reviewFee)
                        txIds.push(...result.txIds)
                        for (const optOut of optOuts) {
                            notRemoved.delete(optOut)
                        }
                    } catch (error) {
                        failure = error
                        // Co-signers still have to sign, so the holdings stay.
                        if (!(error instanceof SignRequestProposedError)) break
                    }
                }
            }

            const removed = paramsList.filter(p => !notRemoved.has(p))
            const removedAssetIds = removed.map(p => p.assetId)
            if (failure !== undefined && removedAssetIds.length === 0) {
                throw failure
            }

            for (const sender of senders) {
                const assetIds = removed
                    .filter(p => p.sender === sender)
                    .map(p => p.assetId)
                if (assetIds.length === 0) continue
                await deleteAssetHoldings({
                    accountAddress: sender,
                    assetIds,
                    scope,
                })
            }

            return {
                txIds,
                senders,
                ...(failure === undefined
                    ? {}
                    : {
                          error: new PartialAssetOptOutError(
                              removedAssetIds,
                              failure,
                          ),
                      }),
            }
        },
    })

    const optOut = useCallback(
        async (
            params: AssetOptOutParams | AssetOptOutParams[],
        ): Promise<{ txIds: string[] }> => {
            const rawList = Array.isArray(params) ? params : [params]
            // Resolved without starting the mutation, so an empty selection
            // never flips isLoading or clears a previous error.
            if (rawList.length === 0) {
                return { txIds: [] }
            }
            return mutateAsync(rawList)
        },
        [mutateAsync],
    )

    return {
        optOut,
        isLoading,
        isError,
        error,
    }
}

export {
    NonZeroBalanceError,
    CreatorCannotOptOutError,
    PartialAssetOptOutError,
} from '../errors'
export type { AssetOptOutParams, UseAssetOptOutMutationResult }
