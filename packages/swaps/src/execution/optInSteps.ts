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

import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { scopeOfSwapAsset } from '../api/router-ids'
import type { EnsureSwapReceivable } from '../chain-adapter'
import { SwapDestinationNotReadyError } from '../errors'
import type {
    SwapOrder,
    SwapOrderStep,
    SwapQuoteRequest,
    SwapReportedTransaction,
    SwapSignTransactionsStep,
} from '../models'

/** The router's purpose for a step that readies the payout account to hold the asset. */
const OPT_IN_PURPOSE = 'opt_in'

const isOptInStep = (step: SwapOrderStep): step is SwapSignTransactionsStep =>
    step.kind === 'sign-transactions' && step.purpose === OPT_IN_PURPOSE

export type ReadySwapOrderOptInsParams = {
    order: SwapOrder
    /** The payout the user quoted: only this account is readied, for this asset. */
    quoted: Pick<SwapQuoteRequest, 'destinationAddress' | 'destinationAsset'>
    ensureReceivable?: EnsureSwapReceivable
    isCancelled: () => boolean
}

export type ReadiedSwapOrder = {
    /** The order with no opt-in step left to sign. */
    order: SwapOrder
    /** The opt-in transactions sent, to report beside the order's own. */
    reported: SwapReportedTransaction[]
}

/**
 * Runs the order's opt-in steps through the app's own opt-in, which a sponsor
 * pays for when the account can't, never by signing the router's unsigned
 * transaction, which nothing sponsors. Each resolves once the chain confirms
 * it, so no later step pays out to an account that can't hold the asset. A step
 * it can't run, one that names another account or asset than the quote, or one
 * met after a cancel, becomes one the source chain refuses along with the
 * order, never one it signs. Throws `SwapDestinationNotReadyError` when an
 * opt-in fails or is declined.
 */
export const readySwapOrderOptIns = async ({
    order,
    quoted: { destinationAddress, destinationAsset },
    ensureReceivable,
    isCancelled,
}: ReadySwapOrderOptInsParams): Promise<ReadiedSwapOrder> => {
    const reported: SwapReportedTransaction[] = []
    const steps: SwapOrderStep[] = []
    for (const step of order.steps) {
        if (!isOptInStep(step)) {
            steps.push(step)
            continue
        }
        const assetIds = step.feeDelegation?.optInAssetIds ?? []
        if (
            !ensureReceivable ||
            !step.feeDelegation ||
            assetIds.length === 0 ||
            toScopeKey(step.scope) !==
                toScopeKey(scopeOfSwapAsset(destinationAsset)) ||
            step.feeDelegation.account !== destinationAddress ||
            assetIds.some(id => id !== destinationAsset.assetId) ||
            isCancelled()
        ) {
            steps.push({ kind: 'unsupported', routerKind: 'sign_transactions' })
            continue
        }
        for (const assetId of assetIds) {
            let isReady: boolean
            try {
                isReady = await ensureReceivable({
                    address: step.feeDelegation.account,
                    scope: step.scope,
                    assetId,
                    onSubmitted: txIds => {
                        reported.push(
                            ...txIds.map(txHash => ({
                                scope: step.scope,
                                txHash,
                                purpose: step.purpose,
                            })),
                        )
                    },
                })
            } catch (error) {
                throw new SwapDestinationNotReadyError(error)
            }
            if (!isReady) throw new SwapDestinationNotReadyError(null)
        }
    }
    return { order: { ...order, steps }, reported }
}
