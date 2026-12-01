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
    useAssetPricesQuery,
    useAssetsQuery,
    useNativeAsset,
} from '@perawallet/wallet-core-assets'
import {
    truncateAddressOn,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import {
    ethereumBatchBalanceChangeOf,
    netEvmBalanceMoves,
    parseEvmNftAssetId,
    type EvmBatchBalanceChange,
} from '@perawallet/wallet-core-chain-ethereum'
import type { Optional } from '@perawallet/wallet-core-shared'
import {
    useSigningPipeline,
    type TransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import { balanceImpactItemOf, type BalanceImpactItem } from '@modules/signing'
import { useEthereumBatchViews } from '../../hooks/useEthereumBatchViews'
import { requesterHostOf } from '../../utils/contractCallNotice'
import { fungibleIdsOf, nftIdsOf, resolveBatchMoves } from './resolveBatchMoves'

export type UseEthereumBatchBalanceChangeResult = {
    scope: ChainScope
    spend: BalanceImpactItem[]
    receive: BalanceImpactItem[]
    /**
     * False when a call can move assets its calldata doesn't fix, or a moved
     * token isn't one Pera knows and has verified, so the rows may not be all of it.
     */
    isComplete: boolean
    /** A moved asset's record is still being read, so its row would show base units under its id. */
    isLoading: boolean
    /** The site the request came from, as the platform observed it. */
    requesterHost: Optional<string>
}

const UNREADABLE: EvmBatchBalanceChange = { moves: [], isComplete: false }

export const useEthereumBatchBalanceChange =
    (): UseEthereumBatchBalanceChangeResult => {
        const { currentRequest } = useSigningPipeline()
        const { scope, views } = useEthereumBatchViews()
        const nativeAsset = useNativeAsset(scope)
        const isDecoding = useChainCapability(scope.chainId, 'contractDecoding')
        const change = useMemo(
            () =>
                views
                    ? ethereumBatchBalanceChangeOf(views, { isDecoding })
                    : UNREADABLE,
            [views, isDecoding],
        )
        const fungibleIds = useMemo(() => fungibleIdsOf(change.moves), [change])
        const fungibleQuery = useAssetsQuery(scope, fungibleIds, {
            fetchMissing: true,
        })
        const fungible = useMemo(
            () => ({
                records: fungibleQuery.data,
                isSettled: fungibleIds.length === 0 || fungibleQuery.isFetched,
            }),
            [fungibleQuery.data, fungibleQuery.isFetched, fungibleIds.length],
        )
        const nftIds = useMemo(
            () => nftIdsOf(change.moves, fungible),
            [change, fungible],
        )
        const nftQuery = useAssetsQuery(scope, nftIds, { fetchMissing: true })
        const resolved = useMemo(
            () =>
                resolveBatchMoves(change.moves, fungible, {
                    records: nftQuery.data,
                    isSettled: nftIds.length === 0 || nftQuery.isFetched,
                }),
            [
                change,
                fungible,
                nftQuery.data,
                nftQuery.isFetched,
                nftIds.length,
            ],
        )
        // Only once placed: a `transferFrom` contract may turn out to be an NFT collection, which has no price.
        const pricedIds = useMemo(
            () => [
                nativeAsset.assetId,
                ...resolved.moves.flatMap(({ asset }) =>
                    asset.kind === 'token' ? [asset.assetId] : [],
                ),
            ],
            [nativeAsset.assetId, resolved.moves],
        )
        const { data: prices } = useAssetPricesQuery(scope, pricedIds, true, {
            fetchMissing: true,
        })

        const items = useMemo(
            () =>
                netEvmBalanceMoves(resolved.moves).map(({ asset, amount }) => {
                    const assetId =
                        asset.kind === 'native'
                            ? nativeAsset.assetId
                            : asset.assetId
                    const nft =
                        asset.kind === 'nft'
                            ? parseEvmNftAssetId(asset.assetId)
                            : null
                    const record =
                        asset.kind === 'nft'
                            ? nftQuery.data.get(assetId)
                            : fungible.records.get(assetId)
                    return balanceImpactItemOf({
                        assetId,
                        chainId: scope.chainId,
                        asset: asset.kind === 'native' ? nativeAsset : record,
                        baseUnits: amount,
                        usdPrice: prices.get(assetId)?.usdPrice,
                        ...(nft && {
                            collectibleFallback: {
                                title: `#${nft.tokenId}`,
                                subtitle: truncateAddressOn(
                                    scope.chainId,
                                    nft.contract,
                                ),
                            },
                        }),
                    })
                }),
            [
                resolved.moves,
                nativeAsset,
                fungible.records,
                nftQuery.data,
                prices,
                scope.chainId,
            ],
        )

        const request = currentRequest as Optional<TransactionSignRequest>
        return {
            scope,
            spend: items.filter(item => item.direction === 'spend'),
            receive: items.filter(item => item.direction === 'receive'),
            isComplete: change.isComplete && !resolved.hasUntrustedAsset,
            isLoading: resolved.isLoading,
            requesterHost: requesterHostOf(
                request?.sourceMetadata,
                request?.verifiedOrigin,
            ),
        }
    }
