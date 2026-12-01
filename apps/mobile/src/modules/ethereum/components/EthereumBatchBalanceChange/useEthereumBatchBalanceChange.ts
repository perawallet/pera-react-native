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
import {
    ethereumBatchBalanceChangeOf,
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

export type UseEthereumBatchBalanceChangeResult = {
    scope: ChainScope
    spend: BalanceImpactItem[]
    receive: BalanceImpactItem[]
    /** False when a call can move assets its calldata doesn't fix, so the rows may not be all of it. */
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
        const change = useMemo(
            () => (views ? ethereumBatchBalanceChangeOf(views) : UNREADABLE),
            [views],
        )
        const assetIds = useMemo(
            () =>
                change.moves.flatMap(({ asset }) =>
                    asset.kind === 'native' ? [] : [asset.assetId],
                ),
            [change],
        )
        const { data: assets, isFetched } = useAssetsQuery(scope, assetIds, {
            fetchMissing: true,
        })
        const { data: prices } = useAssetPricesQuery(
            scope,
            [nativeAsset.assetId, ...assetIds],
            true,
            { fetchMissing: true },
        )

        const items = useMemo(
            () =>
                change.moves.map(({ asset, amount }) => {
                    const assetId =
                        asset.kind === 'native'
                            ? nativeAsset.assetId
                            : asset.assetId
                    const nft =
                        asset.kind === 'nft'
                            ? parseEvmNftAssetId(asset.assetId)
                            : null
                    return balanceImpactItemOf({
                        assetId,
                        chainId: scope.chainId,
                        asset:
                            asset.kind === 'native'
                                ? nativeAsset
                                : assets.get(assetId),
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
            [change, nativeAsset, assets, prices, scope.chainId],
        )

        const request = currentRequest as Optional<TransactionSignRequest>
        return {
            scope,
            spend: items.filter(item => item.direction === 'spend'),
            receive: items.filter(item => item.direction === 'receive'),
            isComplete: change.isComplete,
            isLoading: !isFetched && assetIds.some(id => !assets.has(id)),
            requesterHost: requesterHostOf(
                request?.sourceMetadata,
                request?.verifiedOrigin,
            ),
        }
    }
