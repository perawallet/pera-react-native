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

import type { Nullable } from '@perawallet/wallet-core-shared'
import { Decimal } from 'decimal.js'
import {
    isQuoteFresh,
    signableStepsOn,
    type EnsureSwapReceivable,
    type ExecuteSwapParams,
    type ExecuteSwapResult,
    type SwapChainAdapter,
    type SwapExecutionContext,
    type SwapSignTransactionsStep,
} from '@perawallet/wallet-core-swaps'
import type { SignedTransaction } from '@perawallet/wallet-core-chain-contract'
import {
    FIXTURE_CHAIN_ID,
    FIXTURE_NATIVE_ASSET_ID,
    FIXTURE_TOKEN_ID,
} from '../chain'
import type { Complete } from '../complete'
import { fixtureDescriptor } from '../descriptor'
import { requestFixtureNode, type FixtureNodeSubmission } from '../node-client'
import {
    fromFixtureRouterAssetId,
    toFixtureRouterAssetId,
} from '../router-asset-id'
import {
    buildFixtureTransaction,
    fixtureSummary,
    type FixtureTransferPayload,
} from '../transaction'

/** Base units of the native asset. */
const NETWORK_FEE = 1

const ensureReceivable: EnsureSwapReceivable = async () => true

/** Each of a step's transactions is base64 of `{ signer, body }` JSON. */
const transactionsOf = (step: SwapSignTransactionsStep) =>
    step.transactions.map(encoded =>
        buildFixtureTransaction(
            step.scope,
            JSON.parse(atob(encoded)) as FixtureTransferPayload,
            fixtureSummary({ kind: 'swap', direction: 'none', icon: 'swap' }),
        ),
    )

const signSteps = (
    steps: SwapSignTransactionsStep[],
    orderId: string,
    context: SwapExecutionContext,
): Promise<Nullable<SignedTransaction[]>> =>
    new Promise(resolve => {
        context.addSignRequest({
            id: orderId,
            type: 'transactions',
            transport: 'callback',
            txs: steps.flatMap(transactionsOf),
            approve: async signed => resolve(signed.flatMap(t => t ?? [])),
            reject: async () => resolve(null),
            error: async () => resolve(null),
        })
    })

const executeSwap = async (
    params: ExecuteSwapParams,
    context: SwapExecutionContext,
): Promise<ExecuteSwapResult> => {
    const { quote, onProgress, isCancelled } = params
    if (!isQuoteFresh(quote)) return { kind: 'stale-quote' }

    onProgress('preparing')
    const order = await context.createOrder(quote.quoteId)
    const steps = signableStepsOn(order, FIXTURE_CHAIN_ID)
    if (!steps || steps.length === 0) {
        await context.reportOrder({
            orderId: order.orderId,
            report: { status: 'cancelled' },
        })
        return {
            kind: 'failed',
            failure: {
                phase: 'prepare',
                reason: steps ? 'no-signable-steps' : 'unsupported-steps',
            },
        }
    }
    if (isCancelled()) return { kind: 'cancelled' }

    onProgress('signing')
    const signed = await signSteps(steps, order.orderId, context)
    if (!signed) return { kind: 'user-rejected' }

    onProgress('submitting')
    context.onOrderSubmitting(order.orderId)
    const { ids: txIds } = await requestFixtureNode<FixtureNodeSubmission>(
        '/transactions',
        {
            body: {
                transactions: signed.map(({ bytes }) => Array.from(bytes)),
            },
        },
    )
    onProgress('updating-status')
    await context.reportOrder({
        orderId: order.orderId,
        report: {
            status: 'sent',
            transactions: txIds.map(txHash => ({
                scope: context.scope,
                txHash,
                purpose: steps[0].purpose,
            })),
        },
    })
    return { kind: 'success', orderId: order.orderId, txIds }
}

export const fixtureSwapAdapter: Complete<SwapChainAdapter> = {
    chainId: FIXTURE_CHAIN_ID,
    nativeAssetId: FIXTURE_NATIVE_ASSET_ID,
    defaultReceiveAssetId: FIXTURE_TOKEN_ID,
    toRouterAssetId: toFixtureRouterAssetId,
    fromRouterAssetId: fromFixtureRouterAssetId,
    maxAmountFeeReserve: async () => new Decimal(NETWORK_FEE),
    holdingReserve: () => new Decimal(0),
    estimateSourceCost: async () => ({
        networkFee: new Decimal(NETWORK_FEE),
        expectedNetworkFee: new Decimal(NETWORK_FEE),
        shortfall: null,
        nativeSymbol: fixtureDescriptor.nativeAsset.symbol,
        nativeDecimals: fixtureDescriptor.nativeAsset.decimals,
    }),
    useEnsureReceivable: () => ensureReceivable,
    executeSwap,
    supportsCosignedSwaps: true,
}
