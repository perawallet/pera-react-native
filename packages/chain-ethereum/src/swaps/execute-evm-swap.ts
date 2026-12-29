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

import { erc20Abi, getAddress, maxUint256 } from 'viem'
import type { Address, Hex, PublicClient } from 'viem'
import type {
    ChainContext,
    ChainScope,
    SignedTransaction,
    TransactionSummary,
    UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    generateOrderedUniqueId,
    logger,
    toBigInt,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    getOpenSubmissionAttempts,
    STALE_OPEN_ATTEMPT_MS,
    SubmissionError,
    UserRejectedSigningError,
    type SubmissionAttempt,
    type TransactionSignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import {
    isQuoteFresh,
    isSwapQuoteGoneError,
    signableStepsOn,
    type ExecuteSwapParams,
    type ExecuteSwapResult,
    type ReportSwapOrderFn,
    type SwapExecutionContext,
    type SwapExecutionFailure,
    type SwapOrder,
    type SwapReportedTransaction,
    type SwapSignTransactionsStep,
    type SwapTransactionStep,
} from '@perawallet/wallet-core-swaps'
import { EvmErrorCode, evmErrorCodeOf, toEvmError } from '../blockchain/errors'
import { createEvmClient } from '../blockchain/utils/createEvmClient'
import type { EvmChain } from '../chains/types'
import type { EthereumTransactionPayload } from '../signing/adapter'
import { decodeEvmStandardCall } from '../signing/standard-calls'
import type { EvmTransferCall } from '../transfer/builder'
import {
    readEvmSurcharge,
    readTransferGasAndPresets,
    SURCHARGE_HEADROOM,
    type EvmPricedTransaction,
} from '../transfer/fees'
import { allocateEthereumNonce } from '../transfer/nonce-pool'
import {
    ETHEREUM_CONFIRMATION_TIMEOUT_MS,
    SubmissionLedgerUnreadableError,
    submitAndRecordEthereumTransactions,
    waitForEvmReceipt,
} from '../transfer/submission'
import { spendApprovalSummary, swapSummary } from '../transfer/summary'
import {
    decodeSwapTransaction,
    type EvmSwapCall,
} from './decode-swap-transaction'
import {
    evmSwapCallLimitsOf,
    simulateEvmSwapCall,
    type EvmSwapCallLimits,
} from './simulate-swap-call'
import { evmShortfallOf } from './source-cost'
import {
    validateEvmSwapTransactions,
    type EvmSwapPlan,
} from './validate-swap-transactions'

// The router's label for the allowance transaction it prepares in a swap step.
const APPROVAL_PURPOSE = 'approval'

const readEvmAllowance = (
    client: PublicClient,
    {
        token,
        owner,
        spender,
    }: { token: Address; owner: Address; spender: Address },
): Promise<bigint> =>
    client.readContract({
        address: token,
        abi: erc20Abi,
        functionName: 'allowance',
        args: [owner, spender],
    })

const failed = (failure: SwapExecutionFailure): ExecuteSwapResult => ({
    kind: 'failed',
    failure,
})

const isUserRejection = (error: unknown): boolean =>
    error instanceof UserRejectedSigningError ||
    (error instanceof Error && error.name === 'LedgerUserRejectedError')

const reportCancelled = async (
    reportOrder: ReportSwapOrderFn,
    orderId: string,
): Promise<void> => {
    try {
        await reportOrder({ orderId, report: { status: 'cancelled' } })
    } catch {
        logger.warn('Failed to report swap cancellation to backend')
    }
}

// A `confirming` row is mined and only awaits finality, which would hold every
// next swap for minutes; only a row with no known outcome can still land.
const isUndecided = ({ status }: SubmissionAttempt): boolean =>
    status === 'submitted' || status === 'unknown'

const hasUndecidedAttempt = async (
    scope: ChainScope,
    sender: Address,
    approvalTxId: Optional<string>,
): Promise<boolean> => {
    try {
        const attempts = await getOpenSubmissionAttempts({
            scope,
            sender,
            flows: ['swap', 'cosign'],
            unevaluatableBefore: Date.now() - STALE_OPEN_ATTEMPT_MS,
        })
        // The approval's receipt was already read; its row stays `submitted`
        // until the reconciler's next pass.
        return attempts.some(
            attempt =>
                isUndecided(attempt) &&
                !(approvalTxId && attempt.txIds.includes(approvalTxId)),
        )
    } catch (error) {
        // Failing open would let a rebuild broadcast unguarded.
        logger.warn('swap: rebuild guard lookup failed, refusing', { error })
        return true
    }
}

const toPlan = (
    steps: readonly SwapSignTransactionsStep[],
    { quote }: ExecuteSwapParams,
    { scope }: SwapExecutionContext,
    chain: EvmChain,
): EvmSwapPlan =>
    validateEvmSwapTransactions({
        calls: steps
            .flatMap(step => step.transactions)
            .map(decodeSwapTransaction),
        request: quote.request,
        scope,
        chain,
    })

const requestSignature = (
    addSignRequest: (request: TransactionSignRequest) => void,
    source: ExecuteSwapParams['signingSource'],
    unsigned: UnsignedTransaction,
): Promise<SignedTransaction> =>
    new Promise((resolve, reject) => {
        const request: UnsignedTransactionSignRequest = {
            id: generateOrderedUniqueId(),
            type: 'transactions',
            transport: 'callback',
            sourceType: 'local',
            txs: [unsigned],
            sourceMetadata: source,
            approve: async ([signed]) => {
                if (signed) {
                    resolve(signed)
                } else {
                    reject(new Error('The swap transaction came back unsigned'))
                }
            },
            reject: async () => {
                reject(new UserRejectedSigningError())
            },
            error: async (error: Error) => {
                reject(error)
            },
        }
        addSignRequest(request)
    })

/** `maxCost` in wei: what the transaction could spend of the native asset, an OP-stack surcharge with its headroom included. */
type BuiltCall = {
    unsigned: UnsignedTransaction
    transaction: EvmPricedTransaction
    maxCost: bigint
}

const buildCall = async (
    client: PublicClient,
    chain: EvmChain,
    scope: ChainScope,
    sender: Address,
    call: EvmSwapCall,
    summary: TransactionSummary,
): Promise<BuiltCall> => {
    const { chainId, to, value, data } = call
    const transfer: EvmTransferCall = { chainId, from: sender, to, value, data }
    const [nonce, fees] = await Promise.all([
        allocateEthereumNonce({ client, scope, sender }),
        readTransferGasAndPresets(client, transfer, chain, scope.networkId),
    ])
    const { maxFeePerGas, maxPriorityFeePerGas } = fees.presets.normal
    const transaction: EvmPricedTransaction = {
        type: 'eip1559',
        chainId,
        nonce,
        to,
        value,
        data,
        gas: fees.gasLimit,
        maxFeePerGas,
        maxPriorityFeePerGas,
    }
    const surcharge = await readEvmSurcharge(client, chain, transaction)
    const payload: EthereumTransactionPayload = {
        from: sender,
        transaction,
        ...(surcharge > 0n && { surcharge }),
    }
    return {
        unsigned: { scope, payload, summary, chainData: { family: 'evm' } },
        transaction,
        maxCost:
            value +
            fees.gasLimit * maxFeePerGas +
            SURCHARGE_HEADROOM * surcharge,
    }
}

const submit = (
    client: PublicClient,
    chain: EvmChain,
    { scope, summary, chainData }: UnsignedTransaction,
    signed: SignedTransaction,
): Promise<string[]> =>
    submitAndRecordEthereumTransactions({
        client,
        chain,
        scope,
        signedTransactions: [signed.bytes],
        flow: 'swap',
        historyEntries: [{ summary, chainData }],
    })

type SignedCall = { unsigned: UnsignedTransaction; signed: SignedTransaction }

const isSignedCall = (
    outcome: SignedCall | ExecuteSwapResult,
): outcome is SignedCall => 'signed' in outcome

const buildAndSign = async (
    client: PublicClient,
    chain: EvmChain,
    sender: Address,
    call: EvmSwapCall,
    summary: TransactionSummary,
    step: SwapTransactionStep,
    { signingSource }: ExecuteSwapParams,
    { scope, addSignRequest }: SwapExecutionContext,
    check: { limits: EvmSwapCallLimits; isApprovalSent: boolean },
): Promise<SignedCall | ExecuteSwapResult> => {
    let built: BuiltCall
    let shortfall: ReturnType<typeof evmShortfallOf>
    try {
        built = await buildCall(client, chain, scope, sender, call, summary)
        shortfall = evmShortfallOf(
            await client.getBalance({ address: sender }),
            built.maxCost,
        )
    } catch (error) {
        logger.warn('[swap] building a transaction failed', {
            error: `${error}`,
        })
        return failed({
            phase: 'prepare',
            reason: 'prepare-failed',
            error: toEvmError(error, chain.row.nativeAsset.symbol),
            step,
        })
    }
    if (shortfall) {
        return failed({
            phase: 'prepare',
            reason: 'insufficient-native-balance',
            chainId: scope.chainId,
            shortfall,
            step,
        })
    }
    const verdict = await simulateEvmSwapCall({
        scope,
        chain,
        sender,
        transaction: built.transaction,
        limits: check.limits,
        isRetriedOnRevert: check.isApprovalSent,
    })
    if (verdict.kind === 'overreach') {
        logger.warn('[swap] simulation refused the order', {
            step,
            reason: verdict.reason,
        })
        return failed({
            phase: 'prepare',
            reason: 'simulation-refused',
            isApprovalSent: check.isApprovalSent,
            ...(check.isApprovalSent && { step: 'swap' as const }),
        })
    }
    if (verdict.kind === 'below-minimum') {
        logger.warn('[swap] simulation pays less than the quoted minimum', {
            reason: verdict.reason,
        })
        return failed({
            phase: 'prepare',
            reason: 'below-minimum',
            ...(check.isApprovalSent && { step: 'swap' as const }),
        })
    }
    if (verdict.kind === 'unchecked') {
        logger.warn('[swap] no simulation, signing on the denylist alone', {
            step,
            reason: verdict.reason,
        })
    }
    try {
        return {
            unsigned: built.unsigned,
            signed: await requestSignature(
                addSignRequest,
                signingSource,
                built.unsigned,
            ),
        }
    } catch (error) {
        if (isUserRejection(error)) return { kind: 'user-rejected' }
        logger.warn('[swap] signing failed', { error: `${error}` })
        return failed({ phase: 'signing', reason: 'signing-failed', step })
    }
}

// The allowance must land before the swap can even be priced, so it is signed,
// sent and awaited on its own. It moves no funds: whatever stops the flow after
// it leaves a grant no larger than this swap.
const sendApproval = async (
    client: PublicClient,
    chain: EvmChain,
    sender: Address,
    { approval, swap }: EvmSwapPlan & { approval: EvmSwapCall },
    input: ExecuteSwapParams,
    context: SwapExecutionContext,
    limits: EvmSwapCallLimits,
): Promise<string | ExecuteSwapResult> => {
    const standard = decodeEvmStandardCall({ ...approval, from: sender })
    const summary = spendApprovalSummary(sender, swap.to, {
        assetRef: { chainId: chain.row.id, assetId: approval.to },
        // The check allows less than the swap's amount, so show what's granted.
        value:
            standard?.kind === 'approve'
                ? standard.value
                : input.quote.request.sourceAmount,
    })
    const outcome = await buildAndSign(
        client,
        chain,
        sender,
        approval,
        summary,
        'approval',
        input,
        context,
        { limits, isApprovalSent: false },
    )
    if (!isSignedCall(outcome)) return outcome
    try {
        input.onProgress('submitting')
        const [txId] = await submit(
            client,
            chain,
            outcome.unsigned,
            outcome.signed,
        )
        await waitForEvmReceipt(
            client,
            txId as Hex,
            ETHEREUM_CONFIRMATION_TIMEOUT_MS,
        )
        return txId
    } catch (error) {
        return failed({
            phase: 'submission',
            reason:
                evmErrorCodeOf(error) === EvmErrorCode.REVERTED
                    ? 'reverted'
                    : 'submission-failed',
            error,
            step: 'approval',
        })
    }
}

const isOrderExpired = ({ expiresAt }: SwapOrder): boolean =>
    expiresAt !== null && Date.now() >= expiresAt

const isRefusedUnsent = (error: unknown): boolean =>
    error instanceof SubmissionLedgerUnreadableError ||
    (error instanceof SubmissionError &&
        error.classification === 'rejected-by-node')

/**
 * Runs a quote through preflight → order → check → approve → swap → report.
 * The approval and the swap go separately because the swap can't be priced
 * until the allowance is mined, which also lets the swap be simulated against
 * the account as the approval left it. Each transaction is simulated before its
 * signature, and an order that takes more than the swap or pays less than the
 * quoted minimum is refused. Waits for
 * the swap's receipt, unlike the Algorand path that needs no wait: the caller
 * refreshes balances and announces the outcome as soon as this resolves.
 *
 * A run given an `approvalTxId` signs no approval: local requests sign without
 * a review, so an order that needs another one goes back to the user.
 */
export const executeEvmSwap = async ({
    ctx,
    chain,
    input,
    context,
}: {
    ctx: ChainContext
    chain: EvmChain
    input: ExecuteSwapParams
    context: SwapExecutionContext
}): Promise<ExecuteSwapResult> => {
    const { quote, onProgress, isCancelled } = input
    const { scope, createOrder, reportOrder } = context
    const { onOrderSubmitting, onOrderRejected } = context

    if (!isQuoteFresh(quote)) return { kind: 'stale-quote' }

    const client = createEvmClient(scope, ctx, chain)
    const sender = getAddress(quote.request.sourceAddress)

    // No preflight against the estimate: it prices an order not yet made, so it
    // can refuse a swap the account can pay. Each transaction's exact check
    // refuses a real shortfall before anything is signed.
    let order: SwapOrder
    try {
        onProgress('preparing')
        order = await createOrder(quote.quoteId)
    } catch (error) {
        if (isSwapQuoteGoneError(error)) return { kind: 'stale-quote' }
        return failed({ phase: 'prepare', reason: 'prepare-failed', error })
    }
    const { orderId } = order
    const cancelOrder = (): void => {
        void reportCancelled(reportOrder, orderId)
    }

    if (isCancelled()) {
        cancelOrder()
        return { kind: 'cancelled' }
    }

    if (await hasUndecidedAttempt(scope, sender, input.approvalTxId)) {
        cancelOrder()
        return { kind: 'verifying-previous' }
    }

    const steps = signableStepsOn(order, scope.chainId)
    if (!steps) {
        cancelOrder()
        return failed({ phase: 'prepare', reason: 'unsupported-steps' })
    }
    const lastStep = steps.at(-1)
    if (!lastStep) {
        cancelOrder()
        return failed({ phase: 'prepare', reason: 'no-signable-steps' })
    }

    let plan: EvmSwapPlan
    try {
        plan = toPlan(steps, input, context, chain)
    } catch (error) {
        // Raw text goes to the log only; it must never reach the toast body.
        logger.warn('[swap] validation failed', { error: `${error}` })
        cancelOrder()
        return failed({ phase: 'prepare', reason: 'quote-mismatch' })
    }

    const amount = toBigInt(quote.request.sourceAmount)
    let approval: Nullable<EvmSwapCall> = plan.approval
    let allowanceBefore = 0n
    if (plan.sourceToken !== null && !plan.isPaidOutLater) {
        const token = plan.sourceToken
        const read = () =>
            readEvmAllowance(client, {
                token,
                owner: sender,
                spender: plan.swap.to,
            })
        // The router may not check, so a failed read only costs a second approval,
        // still bounded by the swap.
        const held = await read()
            .catch(() => read())
            .catch((error: unknown) => {
                logger.warn('[swap] allowance read failed', {
                    error: `${error}`,
                })
                return null
            })
        if (held === null) {
            // With no approval going out the swap spends an allowance of unknown
            // size, so its remaining allowance can't be judged against a bound.
            if (!approval) allowanceBefore = maxUint256
        } else {
            allowanceBefore = held
            if (approval && held >= amount) {
                approval = null
            }
        }
    }

    if (approval && input.approvalTxId) {
        cancelOrder()
        return { kind: 'stale-quote' }
    }

    if (isCancelled()) {
        cancelOrder()
        return { kind: 'cancelled' }
    }

    onProgress('signing')
    const reported: SwapReportedTransaction[] = []
    let approvalTxId: Optional<string>
    if (approval) {
        const outcome = await sendApproval(
            client,
            chain,
            sender,
            { ...plan, approval },
            input,
            context,
            evmSwapCallLimitsOf({
                quote,
                plan,
                step: 'approval',
                amount,
                allowanceBefore,
            }),
        )
        if (typeof outcome !== 'string') {
            cancelOrder()
            return outcome
        }
        approvalTxId = outcome
        reported.push({ scope, txHash: outcome, purpose: APPROVAL_PURPOSE })
    }

    // Past the order's deadline the swap reverts at the user's gas. An approval's
    // wait or the final signature, a Ledger's above all, can outlast it, so it is
    // checked before the swap is signed and again before it is sent. A grant
    // stays, at most this swap's amount, to this order's contract: the re-quote
    // may name another, which leaves it unused. Revoking would cost the user
    // another signature and gas for an allowance XO's own contract holds.
    if (!isQuoteFresh(quote) || isOrderExpired(order)) {
        cancelOrder()
        return {
            kind: 'stale-quote',
            ...(approvalTxId && { approvalTxId }),
        }
    }

    const { sourceAsset, destinationAsset, sourceAmount } = quote.request
    const sourceRef = {
        chainId: sourceAsset.chainId,
        assetId: sourceAsset.assetId,
    }
    const outcome = await buildAndSign(
        client,
        chain,
        sender,
        plan.swap,
        swapSummary(
            sender,
            plan.counterparty,
            { assetRef: sourceRef, value: sourceAmount },
            {
                from: {
                    assetRef: sourceRef,
                    unitName: quote.assetIn.unitName ?? '',
                },
                to: {
                    assetRef: {
                        chainId: destinationAsset.chainId,
                        assetId: destinationAsset.assetId,
                    },
                    unitName: quote.assetOut.unitName ?? '',
                },
            },
        ),
        'swap',
        input,
        context,
        {
            limits: evmSwapCallLimitsOf({
                quote,
                plan,
                step: 'swap',
                amount,
                allowanceBefore,
            }),
            isApprovalSent:
                approval !== null || input.approvalTxId !== undefined,
        },
    )
    if (!isSignedCall(outcome)) {
        cancelOrder()
        return outcome
    }
    // Only the deadline: the signed swap already carries the minimum out the quote's TTL guards.
    // No `approvalTxId`: the user signed this swap, so another one is theirs to confirm.
    if (isOrderExpired(order)) {
        cancelOrder()
        return {
            kind: 'stale-quote',
            ...(approvalTxId && { isApprovalSent: true }),
        }
    }

    let swapTxId: string
    onOrderSubmitting(orderId, { isPaidOutLater: plan.isPaidOutLater })
    try {
        onProgress('submitting')
        ;[swapTxId] = await submit(
            client,
            chain,
            outcome.unsigned,
            outcome.signed,
        )
    } catch (error) {
        if (isRefusedUnsent(error)) onOrderRejected(orderId)
        return failed({
            phase: 'submission',
            reason: 'submission-failed',
            error,
            step: 'swap',
        })
    }
    reported.push({ scope, txHash: swapTxId, purpose: lastStep.purpose })

    try {
        onProgress('updating-status')
        await reportOrder({
            orderId,
            report: { status: 'sent', transactions: reported },
        })
    } catch {
        logger.warn(
            'Failed to report the swap order, transactions already submitted',
        )
    }

    let isUnconfirmed = false
    try {
        await waitForEvmReceipt(
            client,
            swapTxId as Hex,
            ETHEREUM_CONFIRMATION_TIMEOUT_MS,
        )
    } catch (error) {
        if (evmErrorCodeOf(error) === EvmErrorCode.REVERTED) {
            return failed({
                phase: 'submission',
                reason: 'reverted',
                error,
                step: 'swap',
            })
        }
        isUnconfirmed = true
        // Reported and in the ledger: the reconciler settles it from here.
        logger.warn('[swap] receipt not read in time', { error: `${error}` })
    }

    return {
        kind: 'success',
        orderId,
        txIds: reported.map(({ txHash }) => txHash),
        isPaidOutLater: plan.isPaidOutLater,
        isUnconfirmed,
    }
}
