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

import type { Decimal } from 'decimal.js'
import { isCollectible, type PeraAsset } from '@perawallet/wallet-core-assets'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'

export type SendTotalLine = {
    asset: PeraAsset
    /** Display units of `asset`. */
    amount: Decimal
}

export type SendTotal = {
    /** One line per asset the send spends. */
    lines: SendTotalLine[]
    /** In the preferred currency; unset without both prices, and for a collectible. */
    preferredValue: Optional<Decimal>
}

export type SendTotalInput = {
    asset: PeraAsset
    nativeAsset: PeraAsset
    isNativeAsset: boolean
    /** Display units of `asset`. */
    amount: Decimal
    /** Display units of `nativeAsset`. */
    fee: Decimal
    /** `amount` in the preferred currency. */
    amountValue: Nullable<Decimal>
    /** `fee` in the preferred currency. */
    feeValue: Nullable<Decimal>
}

export const sendTotalOf = ({
    asset,
    nativeAsset,
    isNativeAsset,
    amount,
    fee,
    amountValue,
    feeValue,
}: SendTotalInput): SendTotal => ({
    lines: isNativeAsset
        ? [{ asset, amount: amount.plus(fee) }]
        : [
              { asset, amount },
              { asset: nativeAsset, amount: fee },
          ],
    preferredValue:
        !isCollectible(asset) && amountValue && feeValue
            ? amountValue.plus(feeValue)
            : undefined,
})
