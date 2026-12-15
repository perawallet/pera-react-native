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
import type { Decimal } from 'decimal.js'
import {
    displayCurrencyToAssetId,
    isCollectible,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    assetFromHoldingLiteRow,
    type AccountHoldingsLiteRow,
} from '@perawallet/wallet-core-accounts'
import { pow10, type Nullable } from '@perawallet/wallet-core-shared'
import {
    toAssetUnitPrice,
    type AssetFiatConverter,
    type AssetFiatValue,
    type AssetUnitPrice,
    type CollectibleDisplayItem,
} from '@modules/assets'

export type UseAssetListItemViewProps = {
    holding: AccountHoldingsLiteRow
    chainId: ChainId
    convertFiat: AssetFiatConverter
    /** Set for a group member: USD per whole unit the group header already shows. */
    groupUsdPrice?: Nullable<Decimal>
}

export type UseAssetListItemViewResult = {
    asset: ReturnType<typeof assetFromHoldingLiteRow>
    amount: Decimal
    /** `amount`, or null for the placeholder zero of a chain whose first read failed. */
    displayAmount: Nullable<Decimal>
    fiat: AssetFiatValue
    fiatAssetId: Nullable<string>
    /** Null hides the price line: no price, or none worth showing. */
    unitPrice: Nullable<AssetUnitPrice>
    collectibleItem: Nullable<CollectibleDisplayItem>
}

export const useAssetListItemView = ({
    holding,
    chainId,
    convertFiat,
    groupUsdPrice,
}: UseAssetListItemViewProps): UseAssetListItemViewResult => {
    const asset = useMemo(
        () => assetFromHoldingLiteRow(holding, chainId),
        [holding, chainId],
    )

    const amount = useMemo(
        () =>
            asset ? holding.amount.div(pow10(asset.decimals)) : holding.amount,
        [holding.amount, asset],
    )

    const fiat = useMemo(
        () =>
            convertFiat(
                { chainId, assetId: holding.assetId },
                holding.usdPrice,
                amount,
            ),
        [convertFiat, chainId, holding.assetId, holding.usdPrice, amount],
    )

    // A member priced as its group repeats the header's line; one priced on
    // its own (a bridged variant) keeps it.
    const isPricedAsGroup =
        groupUsdPrice != null &&
        holding.usdPrice !== null &&
        holding.usdPrice.eq(groupUsdPrice)

    const unitPrice = useMemo(
        () =>
            isPricedAsGroup
                ? null
                : toAssetUnitPrice({
                      convertFiat,
                      ref: { chainId, assetId: holding.assetId },
                      usdPrice: holding.usdPrice,
                      usdChange24hPercent: holding.usdChange24hPercent,
                  }),
        [
            isPricedAsGroup,
            convertFiat,
            chainId,
            holding.assetId,
            holding.usdPrice,
            holding.usdChange24hPercent,
        ],
    )

    const collectibleItem = useMemo(() => {
        if (asset && isCollectible(asset)) {
            return {
                assetId: holding.assetId,
                asset,
                collectible: asset.peraMetadata?.collectible,
                amount,
            }
        }
        return null
    }, [asset, holding.assetId, amount])

    return {
        asset,
        amount,
        displayAmount: fiat.isPlaceholderZero ? null : amount,
        fiat,
        fiatAssetId: displayCurrencyToAssetId(fiat.displayCurrency, chainId),
        unitPrice,
        collectibleItem,
    }
}
