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
    toWholeUnits,
    useIsNativeAssetId,
    useNativeAsset,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Maybe, Optional } from '@perawallet/wallet-core-shared'
import {
    sendTotalOf,
    type SendTotal,
} from '@perawallet/wallet-core-transactions'
import { usePreferredAmount } from '@components/PreferredAmount'

export type UseSendTotalResult = SendTotal & {
    /** True until the fee is known, with no lines meanwhile. */
    isPending: boolean
    /** True while either price behind `preferredValue` is still loading. */
    isPreferredPending: boolean
}

type UseSendTotalInput = {
    scope: ChainScope
    asset: Maybe<PeraAsset>
    /** Display units of `asset`. */
    amount: Optional<Decimal>
    /** Base units of the chain's native asset. */
    feeAmount: Optional<Decimal>
}

export const useSendTotal = ({
    scope,
    asset,
    amount,
    feeAmount,
}: UseSendTotalInput): UseSendTotalResult => {
    const nativeAsset = useNativeAsset(scope)
    const isNativeAssetId = useIsNativeAssetId(scope)

    const fee = useMemo(
        () => (feeAmount ? toWholeUnits(feeAmount, nativeAsset) : undefined),
        [feeAmount, nativeAsset],
    )

    const { convertedValue: amountValue, isPending: isAmountPricePending } =
        usePreferredAmount(
            amount,
            asset?.assetId ?? nativeAsset.assetId,
            undefined,
            scope,
        )
    const { convertedValue: feeValue, isPending: isFeePricePending } =
        usePreferredAmount(fee, nativeAsset.assetId, undefined, scope)

    const isPreferredPending = isAmountPricePending || isFeePricePending

    return useMemo(() => {
        if (!asset || !amount || !fee) {
            return {
                lines: [],
                preferredValue: undefined,
                isPending: true,
                isPreferredPending,
            }
        }
        const total = sendTotalOf({
            asset,
            nativeAsset,
            isNativeAsset: isNativeAssetId(asset.assetId),
            amount,
            fee,
            amountValue,
            feeValue,
        })
        return { ...total, isPending: false, isPreferredPending }
    }, [
        asset,
        amount,
        fee,
        isNativeAssetId,
        nativeAsset,
        amountValue,
        feeValue,
        isPreferredPending,
    ])
}
