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
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { SwapQuote } from '@perawallet/wallet-core-swaps'
import {
    AlgodErrorCode,
    isAlgodError,
    mapToDisplayableTransaction,
    toAlgodError,
} from '../blockchain'
import { isAlgorandNativeAssetId } from '../descriptor'
import {
    GroupSimulationFailedError,
    simulateEachGroup,
    simulateInnerTransactions,
} from '../signing/simulateImpact'
import type {
    PeraDisplayableTransaction,
    PeraTransaction,
} from '../blockchain/models/algosdk-shapes'

// Plain transfers out of the account, such as a fee or an opt-in, never pay it.
const canPay = (group: PeraTransaction[], swapper: string): boolean =>
    group
        .map(mapToDisplayableTransaction)
        .some(tx => tx?.sender !== swapper || tx?.txType === 'appl')

// algod names a missing opt-in, balance or round apart from the program's own
// refusal; a node that is behind gives those for a good swap.
const isRefusedByProgram = (error: GroupSimulationFailedError): boolean =>
    isAlgodError(
        toAlgodError(new Error(error.message)),
        AlgodErrorCode.LOGIC_EVAL_ERROR,
    )

const simulatePayouts = async (
    groups: PeraTransaction[][],
    swapper: string,
    scope: ChainScope,
): Promise<Nullable<PeraDisplayableTransaction[]>> => {
    if (!groups.some(group => canPay(group, swapper))) {
        throw new Error('no group of the order can pay the account')
    }
    let inner: PeraDisplayableTransaction[] = []
    for (const [index, group] of groups.entries()) {
        if (!canPay(group, swapper)) continue
        try {
            inner.push(...(await simulateEachGroup(group, scope)))
        } catch (e) {
            if (!(e instanceof GroupSimulationFailedError)) throw e
            logger.warn('[swap] a group fails in simulation', {
                index,
                error: `${e}`,
            })
            if (index === 0) {
                if (isRefusedByProgram(e)) return null
                throw e
            }
            // It may need what an earlier group does, so run them as one.
            inner = await simulateInnerTransactions(
                groups.slice(0, index + 1).flat(),
                scope,
            )
        }
    }
    return inner
}

/**
 * Base units of the quoted output asset the order would pay to its destination.
 * Counts what arrives and never offsets it with a fee paid in the same asset.
 * Zero when a program refuses the order's first group: nothing before it could
 * change that. Rejects when no group could pay the account, as in an order paid
 * out later; when the first group fails for any other reason, which a node
 * that is behind also gives; when the node gives no answer; and when a later
 * group fails both alone and run as one with those before it, which can't tell
 * a bad swap from a dependent one.
 */
export const simulateSwapReceived = async (
    groups: PeraTransaction[][],
    {
        sourceAddress,
        destinationAddress,
        destinationAsset: { assetId },
    }: SwapQuote['request'],
    scope: ChainScope,
): Promise<Decimal> => {
    const amountTo = (tx: PeraDisplayableTransaction): Decimal => {
        const payment = tx.paymentTransaction
        const axfer = tx.assetTransferTransaction
        const matching =
            axfer?.assetId.toString() === assetId ? axfer : undefined
        const paid = isAlgorandNativeAssetId(assetId) ? payment : matching
        return paid?.receiver === destinationAddress
            ? new Decimal(paid.amount.toString())
            : new Decimal(0)
    }

    const inner = await simulatePayouts(groups, sourceAddress, scope)
    if (!inner) return new Decimal(0)
    return [...groups.flat().map(mapToDisplayableTransaction), ...inner].reduce(
        (sum, tx) => (tx ? sum.plus(amountTo(tx)) : sum),
        new Decimal(0),
    )
}
