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
    abbreviateLargeAmount,
    formatNumber,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { toWholeUnits, type PeraAsset } from '@perawallet/wallet-core-assets'
import type { AssetSupplyDisplay } from '@modules/assets/types/asset-details-display'
import { useLanguage } from '@hooks/useLanguage'
import { UNKNOWN_AMOUNT_PLACEHOLDER } from '@constants/ui'

export type UseAssetMarketStatsResult = {
    supplyText: string
}

export const useAssetMarketStats = ({
    assetDetails,
    supply,
}: {
    assetDetails: PeraAsset
    supply: Nullable<AssetSupplyDisplay>
}): UseAssetMarketStatsResult => {
    // Passed rather than left to formatNumber's default, so a language change
    // reformats a mounted tab instead of keeping the old separator.
    const { currentLanguage } = useLanguage()

    const supplyText = useMemo(() => {
        if (supply === null || supply.amount === null) {
            return UNKNOWN_AMOUNT_PLACEHOLDER
        }

        const wholeUnits = toWholeUnits(supply.amount, assetDetails)
        const { amount, unit } = abbreviateLargeAmount(wholeUnits, 2, {
            from: 'K',
        })
        const { integer, fraction } = formatNumber(amount, 2, currentLanguage)
        return `${integer}${fraction}${unit}`
    }, [supply, assetDetails, currentLanguage])

    return { supplyText }
}
