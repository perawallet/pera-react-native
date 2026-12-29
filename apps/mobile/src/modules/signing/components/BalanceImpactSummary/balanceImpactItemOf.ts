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

import { Decimal } from 'decimal.js'
import {
    isUniqueCollectible,
    PeraAssetType,
    type DisplayableAsset,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    baseUnitsToDisplayUnits,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { BalanceImpactItem } from './useBalanceImpactSummary'

type BalanceImpactItemParams = {
    assetId: string
    chainId: ChainId
    /** Absent while its record is unread; the row then has no amount and shows the id as the unit. */
    asset: Optional<PeraAsset>
    /** Signed base units of the asset: positive is received, negative or zero is spent. */
    baseUnits: Decimal | bigint
    usdPrice?: Decimal
    isFullBalance?: boolean
    /** Names an NFT the store has no record of yet; ignored once `asset` is set. */
    collectibleFallback?: { title: string; subtitle: string }
}

export const balanceImpactItemOf = ({
    assetId,
    chainId,
    asset,
    baseUnits,
    usdPrice,
    isFullBalance = false,
    collectibleFallback,
}: BalanceImpactItemParams): BalanceImpactItem => {
    const signed = new Decimal(baseUnits.toString())
    const fallback = asset ? undefined : collectibleFallback
    const isCollectible =
        !!fallback || asset?.peraMetadata?.type === PeraAssetType.collectible
    // Without metadata, the id still says which asset the row is about.
    const displayAsset: DisplayableAsset = asset ?? {
        assetId,
        unitName: assetId,
    }
    const collectible = asset?.peraMetadata?.collectible
    const collectibleTitle =
        fallback?.title ?? collectible?.title ?? asset?.name ?? `#${assetId}`
    const collectibleSubtitle =
        fallback?.subtitle ??
        [collectible?.collection?.name, assetId].filter(Boolean).join(' · ')

    // An NFT is counted whole; any other figure without decimals is a guess.
    const decimals = asset?.decimals ?? (fallback ? 0 : undefined)

    return {
        assetId,
        chainId,
        asset: displayAsset,
        isCollectible,
        isPureCollectible:
            !!fallback ||
            (isCollectible && !!asset && isUniqueCollectible(asset)),
        direction: signed.gt(0) ? 'receive' : 'spend',
        amount:
            decimals === undefined
                ? null
                : baseUnitsToDisplayUnits(signed.abs(), decimals),
        isFullBalance,
        isNewAsset: false,
        usdPrice,
        collectibleTitle: isCollectible ? collectibleTitle : undefined,
        collectibleSubtitle: isCollectible ? collectibleSubtitle : undefined,
    }
}
