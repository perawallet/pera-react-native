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
import { toWholeUnits, type PeraAsset } from '@perawallet/wallet-core-assets'
import {
    ZERO_DECIMAL,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type {
    ChainNotice,
    ReserveNotice,
    SpendableBalance,
} from '../transfer-adapter'

/**
 * Base units of the native asset the amount has to leave for the fee; undefined
 * while a native send's fee is unknown.
 */
export const reservedSendFee = ({
    isNativeAsset,
    maxFeeAmount,
}: {
    isNativeAsset: boolean
    maxFeeAmount: Optional<Decimal>
}): Optional<Decimal> => (isNativeAsset ? maxFeeAmount : ZERO_DECIMAL)

/** What MAX fills in, in display units. */
export const offeredMaxAmount = ({
    asset,
    spendable,
}: {
    asset: PeraAsset
    spendable: SpendableBalance
}): Decimal => {
    const { emptyAccount, reserveNotice } = spendable
    // When the chain can release the reserve (by closing, or by asking first),
    // MAX offers the whole balance and the amount check explains the reserve.
    const isReserveReleasable =
        !!emptyAccount || (!!reserveNotice && !reserveNotice.isFirm)

    return toWholeUnits(
        isReserveReleasable ? spendable.balance : spendable.max,
        asset,
    )
}

/** Amounts are in display units, `closeAmount` in the native asset's. */
export type SendAmountCheck =
    | { kind: 'valid'; amount: Decimal }
    | { kind: 'invalid' }
    | { kind: 'exceeds-balance' }
    | {
          kind: 'close-account'
          notice: ChainNotice
          closeAmount: Decimal
          keepOpenAmount: Decimal
      }
    | { kind: 'above-reserve'; notice: ReserveNotice; maxAmount: Decimal }

export type SendAmountInput = {
    /** Display units; null when nothing is typed. */
    amount: Nullable<Decimal>
    isNativeAsset: boolean
    asset: PeraAsset
    nativeAsset: PeraAsset
    spendable: SpendableBalance
}

// A zero native payment is valid on-chain, while a zero token send could be
// routed into the Express or inbox flows, which cost the sender real money.
export const checkSendAmount = ({
    amount,
    isNativeAsset,
    asset,
    nativeAsset,
    spendable,
}: SendAmountInput): SendAmountCheck => {
    if (!amount || amount.lt(0) || (!isNativeAsset && amount.isZero())) {
        return { kind: 'invalid' }
    }
    if (amount.gt(toWholeUnits(spendable.balance, asset))) {
        return { kind: 'exceeds-balance' }
    }

    const maxAmount = toWholeUnits(spendable.max, asset)
    if (!amount.gt(maxAmount)) return { kind: 'valid', amount }

    const { emptyAccount, reserveNotice } = spendable
    if (emptyAccount) {
        return {
            kind: 'close-account',
            notice: emptyAccount.notice,
            closeAmount: toWholeUnits(emptyAccount.amount, nativeAsset),
            keepOpenAmount: maxAmount,
        }
    }
    return reserveNotice
        ? { kind: 'above-reserve', notice: reserveNotice, maxAmount }
        : { kind: 'exceeds-balance' }
}
