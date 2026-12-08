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
import { displayCurrencyToAssetId } from '@perawallet/wallet-core-assets'
import type { AssetRef, ChainId } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { PREFERRED_MAX_PRECISION } from '@components/CurrencyAmount'
import type { AssetFiatConverter } from '../hooks/useAssetListFiatConverter'

const ONE = new Decimal(1)

export type AssetUnitPrice = {
    /** The price of one whole unit, in `displayCurrency`. */
    value: Decimal
    displayCurrency: string
    /** Set when `displayCurrency` is a chain's native coin, as the row value's is. */
    currencyAssetId: Nullable<string>
    currencyChainId: Nullable<ChainId>
    /** Percent points, rounded to 2 dp; null hides the change. */
    change24hPercent: Nullable<Decimal>
}

export type ToAssetUnitPriceParams = {
    convertFiat: AssetFiatConverter
    ref: Nullable<AssetRef>
    /** USD per whole unit. */
    usdPrice: Nullable<Decimal>
    /** Percent points (3.18 is +3.18%). */
    usdChange24hPercent: Nullable<Decimal>
}

/** Null when there is no price worth showing: a missing, zero, unconvertible or sub-display-precision one. */
export const toAssetUnitPrice = ({
    convertFiat,
    ref,
    usdPrice,
    usdChange24hPercent,
}: ToAssetUnitPriceParams): Nullable<AssetUnitPrice> => {
    if (usdPrice === null || usdPrice.isZero()) return null
    const { value, displayCurrency } = convertFiat(ref, usdPrice, ONE)
    if (value === null) return null
    // The unit-price format stops at PREFERRED_MAX_PRECISION dp, so anything
    // smaller would render as 0.00.
    if (value.toDecimalPlaces(PREFERRED_MAX_PRECISION).isZero()) return null
    return {
        value,
        displayCurrency,
        currencyAssetId: ref
            ? displayCurrencyToAssetId(displayCurrency, ref.chainId)
            : null,
        currencyChainId: ref?.chainId ?? null,
        // Rounded here so a move that renders as 0.00% is flat, not an arrow.
        change24hPercent: usdChange24hPercent?.toDecimalPlaces(2) ?? null,
    }
}
