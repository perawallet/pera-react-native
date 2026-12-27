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

import {
    getAssetConfigType,
    type AlgorandTransactionView,
} from '@perawallet/wallet-core-chain-algorand/blockchain'
import { useMemo } from 'react'
import {
    baseUnitsToDisplayUnits,
    decodeBytesToText,
    formatNumber,
    abbreviateLargeAmount,
} from '@perawallet/wallet-core-shared'

export const useAssetConfigDisplay = (transaction: AlgorandTransactionView) => {
    const assetConfig = transaction.assetConfigTransaction

    const configType = getAssetConfigType(transaction)
    const assetId = assetConfig?.assetId

    const total = assetConfig?.params?.total
    const decimals = assetConfig?.params?.decimals

    const supply = useMemo(() => {
        const { amount, unit } = total
            ? abbreviateLargeAmount(
                  baseUnitsToDisplayUnits(total, decimals ?? 0),
                  2,
                  { from: 'K' },
              )
            : { amount: undefined, unit: undefined }

        if (!amount) {
            return undefined
        }

        const { integer, fraction } = formatNumber(amount, 2)
        return `${integer}${fraction}${unit}`
    }, [total, decimals])

    const metadataHash = useMemo(
        () => decodeBytesToText(assetConfig?.params?.metadataHash),
        [assetConfig?.params?.metadataHash],
    )

    return {
        assetConfig,
        configType,
        assetId,
        supply,
        metadataHash,
    }
}
