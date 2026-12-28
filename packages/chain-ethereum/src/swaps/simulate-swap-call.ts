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
import type { Address } from 'viem'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import { withTimeout, type Nullable } from '@perawallet/wallet-core-shared'
import type {
    SwapQuote,
    SwapTransactionStep,
} from '@perawallet/wallet-core-swaps'
import { areEvmAddressesEqual } from '../accounts/address-codec'
import type { EvmChain } from '../chains/types'
import { toAllowanceAmount } from '../signing/allowance'
import { fetchEvmTransactionSimulation } from '../simulation/api/endpoints'
import type {
    EvmApprovalChange,
    EvmAssetChange,
    EvmSimulationRequest,
    EvmTransactionSimulation,
} from '../simulation/types'
import type { EvmPricedTransaction } from '../transfer/fees'
import type { EvmSwapPlan } from './validate-swap-transactions'

/** The backend's node can be a block behind right after an approval lands. */
export const SIMULATION_LAG_RETRY_MS = 3000
/** Registration for integrity headers can stall outside the request's own timeout. */
export const SWAP_SIMULATION_DEADLINE_MS = 8000

/** What one swap transaction may take from the account. */
export type EvmSwapCallLimits = {
    /** Null when the swap pays with the native asset. */
    sourceToken: Nullable<Address>
    /** Base units of the source token this transaction may move out; 0 for an approval. */
    sourceTokenAmount: bigint
    /** Wei this transaction may move out; 0 for an approval. */
    nativeAmount: bigint
    /** The only address the account may end up allowing on `sourceToken`; null for a deposit. */
    spender: Nullable<Address>
    /** Base units: the larger of the swap amount and the allowance held before the order. */
    maxAllowance: bigint
    /**
     * What the account must receive, in base units. Null when the quote sets no
     * minimum or this transaction doesn't pay the account itself.
     */
    minimumReceived: Nullable<{ assetId: string; amount: Decimal }>
}

export type EvmSwapSimulationVerdict =
    | { kind: 'within-limits' }
    | { kind: 'overreach'; reason: string }
    | { kind: 'below-minimum'; reason: string }
    | { kind: 'unchecked'; reason: string }

const minimumReceivedOf = ({
    minimumAmountOut,
    request: {
        sourceAsset,
        sourceAddress,
        destinationAsset,
        destinationAddress,
    },
}: SwapQuote): EvmSwapCallLimits['minimumReceived'] =>
    minimumAmountOut &&
    toScopeKey(destinationAsset) === toScopeKey(sourceAsset) &&
    areEvmAddressesEqual(destinationAddress, sourceAddress)
        ? { assetId: destinationAsset.assetId, amount: minimumAmountOut }
        : null

export const evmSwapCallLimitsOf = ({
    quote,
    plan,
    step,
    amount,
    allowanceBefore,
}: {
    quote: SwapQuote
    plan: EvmSwapPlan
    step: SwapTransactionStep
    amount: bigint
    allowanceBefore: bigint
}): EvmSwapCallLimits => ({
    sourceToken: plan.sourceToken,
    sourceTokenAmount: step === 'approval' ? 0n : amount,
    nativeAmount: step === 'approval' ? 0n : plan.swap.value,
    spender: plan.isPaidOutLater ? null : plan.swap.to,
    maxAllowance: amount > allowanceBefore ? amount : allowanceBefore,
    minimumReceived:
        step === 'approval' || plan.isPaidOutLater
            ? null
            : minimumReceivedOf(quote),
})

const approvalOverreachOf = (
    change: EvmApprovalChange,
    { sourceToken, spender, maxAllowance }: EvmSwapCallLimits,
): Nullable<string> => {
    if (change.amount?.isZero()) return null
    const isOwnPair =
        sourceToken !== null &&
        spender !== null &&
        !change.isCollectionWide &&
        change.tokenId === undefined &&
        areEvmAddressesEqual(change.contract, sourceToken) &&
        areEvmAddressesEqual(change.spender, spender)
    if (isOwnPair) {
        // Unlimited is only fine when the account already held an unlimited one.
        const isWithinBound = change.amount
            ? change.amount.lte(maxAllowance.toString())
            : toAllowanceAmount(maxAllowance) === undefined
        if (isWithinBound) return null
    }
    return `grants ${change.contract} to ${change.spender} beyond the order's own approval`
}

/**
 * The first reason the transaction takes more from the account than `limits`
 * allow, or null. Only losses count: what comes back never offsets one.
 */
export const swapSimulationOverreachOf = (
    simulation: Pick<
        Extract<EvmTransactionSimulation, { status: 'success' }>,
        'assetChanges' | 'approvalChanges'
    >,
    limits: EvmSwapCallLimits,
    nativeAssetId: string,
): Nullable<string> => {
    const losses = new Map<string, Decimal>()
    for (const { assetId, amount } of simulation.assetChanges) {
        if (amount.isNegative()) {
            const key = assetId.toLowerCase()
            losses.set(key, (losses.get(key) ?? new Decimal(0)).minus(amount))
        }
    }
    for (const [assetId, loss] of losses) {
        let allowed = 0n
        if (assetId === nativeAssetId.toLowerCase()) {
            allowed = limits.nativeAmount
        } else if (
            limits.sourceToken !== null &&
            areEvmAddressesEqual(assetId, limits.sourceToken)
        ) {
            allowed = limits.sourceTokenAmount
        }
        if (loss.gt(allowed.toString())) {
            return `loses ${loss.toFixed()} of ${assetId}, at most ${allowed} allowed`
        }
    }
    for (const change of simulation.approvalChanges) {
        const reason = approvalOverreachOf(change, limits)
        if (reason) return reason
    }
    return null
}

/** Why the account would receive less than the quoted minimum, or null. */
const receivedShortfallOf = (
    assetChanges: EvmAssetChange[],
    { minimumReceived }: EvmSwapCallLimits,
): Nullable<string> => {
    if (!minimumReceived) return null
    const { assetId, amount } = minimumReceived
    const received = assetChanges
        .filter(
            change => change.assetId.toLowerCase() === assetId.toLowerCase(),
        )
        .reduce((sum, change) => sum.plus(change.amount), new Decimal(0))
    return received.lt(amount)
        ? `receives ${received.toFixed()} of ${assetId}, at least ${amount.toFixed()} quoted`
        : null
}

const wait = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms))

/**
 * Judges what `transaction` would do to `sender`'s account. Only an overreach
 * or a payout below the quoted minimum stops a swap: anything that leaves the transaction unjudged (no service,
 * a revert, a timeout, an unreadable answer) is `unchecked`. Never rejects.
 */
export const simulateEvmSwapCall = async ({
    scope,
    chain,
    sender,
    transaction,
    limits,
    isRetriedOnRevert,
}: {
    scope: ChainScope
    chain: EvmChain
    sender: Address
    transaction: EvmPricedTransaction
    limits: EvmSwapCallLimits
    isRetriedOnRevert: boolean
}): Promise<EvmSwapSimulationVerdict> => {
    const { to } = transaction
    if (!to) return { kind: 'unchecked', reason: 'no recipient' }
    const request: EvmSimulationRequest = {
        from: sender,
        to,
        value: new Decimal((transaction.value ?? 0n).toString()),
        data: transaction.data ?? '0x',
        gas: transaction.gas,
        maxFeePerGas: new Decimal(transaction.maxFeePerGas.toString()),
        maxPriorityFeePerGas: new Decimal(
            transaction.maxPriorityFeePerGas.toString(),
        ),
    }
    const run = (): Promise<EvmTransactionSimulation> =>
        withTimeout(
            fetchEvmTransactionSimulation(scope, chain, request),
            SWAP_SIMULATION_DEADLINE_MS,
            'The swap simulation',
        )
    try {
        let simulation = await run()
        if (simulation.status === 'reverted' && isRetriedOnRevert) {
            await wait(SIMULATION_LAG_RETRY_MS)
            simulation = await run()
        }
        if (simulation.status !== 'success') {
            return { kind: 'unchecked', reason: simulation.status }
        }
        const reason = swapSimulationOverreachOf(
            simulation,
            limits,
            chain.nativeAsset.assetId,
        )
        if (reason) return { kind: 'overreach', reason }
        const shortfall = receivedShortfallOf(simulation.assetChanges, limits)
        return shortfall
            ? { kind: 'below-minimum', reason: shortfall }
            : { kind: 'within-limits' }
    } catch (error) {
        return { kind: 'unchecked', reason: `${error}` }
    }
}
