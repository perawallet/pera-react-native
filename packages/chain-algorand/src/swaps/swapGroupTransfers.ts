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
import type { Nullable } from '@perawallet/wallet-core-shared'
import { swapFeeOf, type SwapQuote } from '@perawallet/wallet-core-swaps'
import { ALGORAND_CHAIN_ID } from '../chain-id'
import { algorandDescriptor } from '../descriptor'
import type { PeraDisplayableTransaction } from '../blockchain/models/algosdk-shapes'

/** One atomic group, pre-signed slots included; null where a slot can't be displayed. */
type SwapGroupTransactions = Nullable<PeraDisplayableTransaction>[]

type Transfer = { assetId: string; amount: Decimal }

const transferOf = (tx: PeraDisplayableTransaction): Nullable<Transfer> => {
    const payment = tx.paymentTransaction
    if (payment) {
        return {
            assetId: algorandDescriptor.nativeAsset.ref.assetId,
            amount: new Decimal(payment.amount.toString()),
        }
    }
    const axfer = tx.assetTransferTransaction
    if (axfer) {
        return {
            assetId: axfer.assetId.toString(),
            amount: new Decimal(axfer.amount.toString()),
        }
    }
    return null
}

/** Whether the group takes funds out of the swapper's account, network fees aside. */
export const movesSwapperFunds = (
    group: SwapGroupTransactions,
    quote: SwapQuote,
): boolean =>
    group.some(
        tx =>
            tx === null ||
            (tx.sender === quote.request.sourceAddress &&
                transferOf(tx)?.amount.greaterThan(0)),
    )

/** Whether the group does nothing but pay the Pera fee the quote showed. */
export const paysOnlyPeraFee = (
    group: SwapGroupTransactions,
    quote: SwapQuote,
): boolean => {
    const fee = swapFeeOf(quote, 'pera')
    if (!fee || fee.asset.chainId !== ALGORAND_CHAIN_ID) return false

    let paid = new Decimal(0)
    for (const tx of group) {
        const transfer = tx && transferOf(tx)
        if (
            !transfer ||
            tx.sender !== quote.request.sourceAddress ||
            transfer.assetId !== fee.asset.assetId
        ) {
            return false
        }
        paid = paid.plus(transfer.amount)
    }
    return paid.greaterThan(0) && paid.lessThanOrEqualTo(fee.amount.ceil())
}
