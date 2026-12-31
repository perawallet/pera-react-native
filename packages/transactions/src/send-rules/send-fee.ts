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
import { toWholeUnits, type PeraAsset } from '@perawallet/wallet-core-assets'
import {
    ZERO_DECIMAL,
    type Maybe,
    type Optional,
} from '@perawallet/wallet-core-shared'

export type SendFeeChecks = {
    isFeeCoverageChecked: boolean
    isMaxResized: boolean
}

export const sendFeeChecksFor = ({
    hasSendFlow,
    isNativeAsset,
    isMaxAmount,
}: {
    hasSendFlow: boolean
    isNativeAsset: boolean
    isMaxAmount: boolean
}): SendFeeChecks => {
    // With a send-flow adapter the amount step already sizes a native send
    // against its reserve, but holds nothing back for an asset send's fee.
    const isFeeCoverageChecked = !hasSendFlow || !isNativeAsset

    return {
        isFeeCoverageChecked,
        isMaxResized: isMaxAmount && isFeeCoverageChecked && isNativeAsset,
    }
}

export type ResizeMaxInput = {
    /** Display units. */
    amount: Optional<Decimal>
    isMaxResized: boolean
    asset: Maybe<PeraAsset>
    /** Base units of the native asset: what the sender can spend with no fee taken off. */
    nativeMax: Optional<Decimal>
    /** Base units of the native asset. */
    maxFeeAmount: Optional<Decimal>
}

/** The amount to review, in display units. */
export const resizeMaxAmount = ({
    amount,
    isMaxResized,
    asset,
    nativeMax,
    maxFeeAmount,
}: ResizeMaxInput): Optional<Decimal> => {
    if (!isMaxResized || !asset || !nativeMax || !maxFeeAmount) return amount

    return toWholeUnits(
        Decimal.max(nativeMax.minus(maxFeeAmount), ZERO_DECIMAL),
        asset,
    )
}

export type SendFeeCoverage =
    | { kind: 'pending' }
    | { kind: 'covered' }
    /** `maxFeeAmount` is in base units of the native asset. */
    | { kind: 'shortfall'; maxFeeAmount: Decimal }

export type SendFeeCoverageInput = SendFeeChecks & {
    isNativeAsset: boolean
    /** Base units of the asset sent. */
    amountBaseUnits: Optional<Decimal>
    /** Base units of the native asset: what the sender can spend with no fee taken off. */
    nativeMax: Optional<Decimal>
    /** Base units of the native asset. */
    maxFeeAmount: Optional<Decimal>
}

// A node refuses a send its native balance can't cover at the selected preset's
// worst-case fee, so this is checked before signing.
export const sendFeeCoverageOf = ({
    isFeeCoverageChecked,
    isMaxResized,
    isNativeAsset,
    amountBaseUnits,
    nativeMax,
    maxFeeAmount,
}: SendFeeCoverageInput): SendFeeCoverage => {
    if (!maxFeeAmount) return { kind: 'pending' }
    if (!isFeeCoverageChecked) return { kind: 'covered' }
    if (!nativeMax || !amountBaseUnits) return { kind: 'pending' }

    const nativeNeeded = isNativeAsset
        ? amountBaseUnits.plus(maxFeeAmount)
        : maxFeeAmount
    // A MAX that re-sizes to nothing leaves the whole balance for the fee, which
    // `nativeMax < amount + fee` doesn't catch: sending zero would only burn the fee.
    const isEmptyMax = isMaxResized && amountBaseUnits.isZero()

    return isEmptyMax || nativeMax.lt(nativeNeeded)
        ? { kind: 'shortfall', maxFeeAmount }
        : { kind: 'covered' }
}
