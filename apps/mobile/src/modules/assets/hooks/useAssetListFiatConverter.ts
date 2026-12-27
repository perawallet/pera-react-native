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
import { Decimal } from 'decimal.js'
import { useCurrency } from '@perawallet/wallet-core-currencies'
import { findNativeAsset } from '@perawallet/wallet-core-assets'
import type { Maybe, Nullable } from '@perawallet/wallet-core-shared'
import {
    type AssetRef,
    type ChainId,
} from '@perawallet/wallet-core-chain-contract'
import { useHomeChainScope } from '@hooks/useHomeChainScope'

export type AssetFiatValue = {
    displayCurrency: string
    value: Nullable<Decimal>
    /** The native zero seeded after a chain's first read failed: the amount is unknown too, not 0. */
    isPlaceholderZero?: boolean
}

export type AssetFiatConverter = (
    /** Null for a plain USD amount that isn't one asset's holding. */
    ref: Nullable<AssetRef>,
    usdPrice: Maybe<Decimal>,
    amountDisplayUnits: Decimal,
) => AssetFiatValue

/**
 * Returns a stable function that converts a single holding to the preferred
 * currency. The exchange rates are read **once** here at the list level (no
 * per-row React Query observers), and visible rows call the returned function
 * during render — so the conversion is done only for the ~handful of on-screen
 * rows, not all N holdings on every data change. Converts as `usePreferredAmount`
 * does, a zero amount without a price included.
 */
const NO_CHAIN_IDS: ReadonlySet<ChainId> = new Set()

/**
 * `unreadChainIds`: chains whose holdings no read vouches for, so a zero there
 * has no value. `placeholderChainIds`: chains whose first read failed, the only
 * ones whose native zero is a placeholder rather than a balance.
 */
export const useAssetListFiatConverter = (
    unreadChainIds: ReadonlySet<ChainId> = NO_CHAIN_IDS,
    placeholderChainIds: ReadonlySet<ChainId> = NO_CHAIN_IDS,
): AssetFiatConverter => {
    const scope = useHomeChainScope()
    const { preferredCurrency, usdToPreferred } = useCurrency(scope)

    return useCallback(
        (ref, knownUsdPrice, amountDisplayUnits) => {
            // A placeholder zero is unknown, not worth nothing.
            if (
                ref !== null &&
                amountDisplayUnits.isZero() &&
                unreadChainIds.has(ref.chainId)
            ) {
                return {
                    displayCurrency: preferredCurrency,
                    value: null,
                    isPlaceholderZero:
                        placeholderChainIds.has(ref.chainId) &&
                        findNativeAsset(ref.chainId)?.assetId === ref.assetId,
                }
            }
            // Holding none is worth nothing, whether or not the asset is priced.
            const usdPrice =
                knownUsdPrice ??
                (amountDisplayUnits.isZero() ? new Decimal(0) : null)
            if (usdPrice === null) {
                return { displayCurrency: preferredCurrency, value: null }
            }

            return {
                displayCurrency: preferredCurrency,
                value: usdToPreferred(amountDisplayUnits.mul(usdPrice)),
            }
        },
        [
            preferredCurrency,
            usdToPreferred,
            unreadChainIds,
            placeholderChainIds,
        ],
    )
}
