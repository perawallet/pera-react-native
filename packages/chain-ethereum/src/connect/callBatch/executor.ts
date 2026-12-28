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

import {
    bytesToHex,
    getAddress,
    hexToBytes,
    keccak256,
    parseTransaction,
} from 'viem'
import type { Address, Hex } from 'viem'
import {
    toScopeKey,
    type ChainContext,
    type SignedTransaction,
    type UnsignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import {
    DappRequestCodedError,
    type PreparedDappBatch,
} from '@perawallet/wallet-core-connections'
import { whenAppUnlocked } from '@perawallet/wallet-core-security'
import {
    logger,
    withLockIfFree,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import {
    DuplicateTransactionBatchError,
    getRunningTransactionBatches,
    getSubmissionAttemptsByTxIds,
    getTransactionBatch,
    recordTransactionBatch,
    OPEN_SUBMISSION_STATUSES,
    REVIEW_APPROVAL_TTL_MS,
    retireReviewApproval,
    signTransactionsInBackground,
    updateTransactionBatch,
    SubmissionError,
    type ReviewApproval,
    type ReviewApprovalRef,
    type SubmissionHistoryEntry,
    type SubmissionStatus,
    type TransactionBatch,
    type TransactionBatchOutcome,
} from '@perawallet/wallet-core-signing'
import { toEvmError } from '../../blockchain/errors'
import { createEvmClient } from '../../blockchain/utils/createEvmClient'
import type { EvmChain } from '../../chains/types'
import { allocateEthereumNonce } from '../../transfer/nonce-pool'
import {
    ETHEREUM_CONFIRMATION_TIMEOUT_MS,
    isTransactionKnownToNode,
    NonceCollisionError,
    SubmissionLedgerUnreadableError,
    submitAndRecordEthereumTransactions,
    submitEthereumTransactions,
} from '../../transfer/submission'
import {
    buildEthereumSendTransaction,
    type EthereumSendTransactionRequest,
} from '../sendTransaction'
import { EIP5792_ERROR_CODE } from './codes'
import { readEvmTransaction } from '../../signing/adapter'
import { previewEthereumCall, type PreparedEthereumCallBatch } from './prepare'

/**
 * What a batch row holds: each call, with `value` in wei and `gas` and
 * `gasCeiling` in gas units, and the most per gas a later call may be signed
 * at, in wei; all decimal strings. A call without `gasCeiling` had none on its
 * review, so only its fee per gas is capped.
 */
export type EthereumCallBatchPayload = {
    calls: {
        to: Address
        value: string
        data: Hex
        gas?: string
        gasCeiling?: string
    }[]
    maxFeePerGasCeiling: string
}

export type CallBatchExecutorDeps = {
    /** `approval` names the review the user approved the call on, and its place there. */
    signTransaction?: (
        tx: UnsignedTransaction,
        approval: ReviewApprovalRef,
    ) => Promise<SignedTransaction>
    whenUnlocked?: () => Promise<void>
    /** How long one call's receipt is awaited before the next sync tick picks the batch up. */
    confirmationTimeoutMs?: number
}

const BATCH_SIGNING_SOURCE = {
    name: 'Batched transaction',
    description: 'The next transaction of a batch you approved',
}

const ALL_SUBMISSION_STATUSES: readonly SubmissionStatus[] = [
    ...OPEN_SUBMISSION_STATUSES,
    'confirmed',
    'failed',
    'replaced',
]

const signInBackground = async (
    tx: UnsignedTransaction,
    approval: ReviewApprovalRef,
): Promise<SignedTransaction> => {
    const [signed] = await signTransactionsInBackground(
        [tx],
        BATCH_SIGNING_SOURCE,
        approval,
    )
    return signed
}

// Per JS realm only: a sync tick never stacks a second run of one batch. Other
// extension contexts are kept apart by the conditional row write and sign lock.
const runningBatches = new Set<string>()

// `${batchId}:${position}` of each call refused once while being built.
const refusedBuilds = new Set<string>()

const SIGN_LOCK_PREFIX = 'pera-call-batch-sign:'

const toPayload = ({
    calls,
    maxFeePerGasCeiling,
    gasCeilings,
}: PreparedEthereumCallBatch): EthereumCallBatchPayload => ({
    calls: calls.map(({ to, value, data, gas }, position) => {
        const gasCeiling = gasCeilings[position]
        return {
            to,
            value: value.toString(),
            data,
            ...(gas !== undefined && { gas: gas.toString() }),
            ...(gasCeiling !== undefined && {
                gasCeiling: gasCeiling.toString(),
            }),
        }
    }),
    maxFeePerGasCeiling: maxFeePerGasCeiling.toString(),
})

const ceilingOf = (batch: TransactionBatch): bigint =>
    BigInt((batch.payload as EthereumCallBatchPayload).maxFeePerGasCeiling)

const gasCeilingOf = (
    batch: TransactionBatch,
    position: number,
): Optional<bigint> => {
    const gasCeiling = (batch.payload as EthereumCallBatchPayload).calls[
        position
    ]?.gasCeiling
    return gasCeiling === undefined ? undefined : BigInt(gasCeiling)
}

const callsOf = (batch: TransactionBatch): EthereumSendTransactionRequest[] => {
    const { calls } = batch.payload as EthereumCallBatchPayload
    const from = getAddress(batch.sender)
    return calls.map(({ to, value, data, gas }) => ({
        from,
        to,
        value: BigInt(value),
        data,
        ...(gas !== undefined && { gas: BigInt(gas) }),
    }))
}

type Verdict = 'confirmed' | 'reverted' | 'failed' | 'pending' | 'resend'

/**
 * A signed call not yet handed to the node, with what its history row shows.
 * `isRecorded` when a ledger row already holds it, so a resend adds none.
 */
type Unsent = {
    signed: SignedTransaction
    entry: SubmissionHistoryEntry
    isRecorded: boolean
}

type SendResult = 'sent' | 'refused' | 'deferred'

const historyEntryOf = (
    unsigned: UnsignedTransaction,
): SubmissionHistoryEntry => ({
    summary: unsigned.historySummary ?? unsigned.summary,
    chainData: unsigned.chainData,
})

/** The signed bytes the row kept for `txId`, when they hash to it. */
const savedSignedOf = (
    batch: TransactionBatch,
    txId: string,
): Optional<SignedTransaction> => {
    if (batch.signedRaw === null) return undefined
    const raw = batch.signedRaw as Hex
    return keccak256(raw) === txId
        ? { scope: batch.scope, id: txId, bytes: hexToBytes(raw) }
        : undefined
}

/**
 * True while another running batch of the sender keeps signed bytes at `nonce`:
 * they may not be on the ledger yet, and are resent as they are. A failed read
 * counts as held.
 */
const isNonceHeldByAnotherBatch = async (
    batch: TransactionBatch,
    nonce: number,
): Promise<boolean> => {
    try {
        const running = await getRunningTransactionBatches({
            chainId: batch.scope.chainId,
        })
        return running.some(other => {
            if (
                other.id === batch.id ||
                toScopeKey(other.scope) !== toScopeKey(batch.scope) ||
                getAddress(other.sender) !== getAddress(batch.sender)
            ) {
                return false
            }
            const saved = savedSignedOf(other, other.txIds[other.position])
            return (
                saved !== undefined &&
                parseTransaction(bytesToHex(saved.bytes)).nonce === nonce
            )
        })
    } catch (error) {
        logger.warn('[ethereum] running batches could not be read', { error })
        return true
    }
}

/**
 * Records the approved batch with its signed first call, then runs it in the
 * background. Resolves once the record exists, before anything is sent.
 */
export const startEthereumCallBatch = async (
    ctx: ChainContext,
    chain: EvmChain,
    prepared: PreparedDappBatch,
    first: SignedTransaction,
    approval: ReviewApproval,
    deps: CallBatchExecutorDeps = {},
): Promise<void> => {
    const request = prepared.request as PreparedEthereumCallBatch
    let batch: TransactionBatch
    try {
        batch = await recordTransactionBatch({
            scope: prepared.first.scope,
            sender: request.from,
            batchId: prepared.batchId,
            approvalToken: approval.token,
            payload: toPayload(request),
            txIds: [first.id],
            signedRaw: bytesToHex(first.bytes),
        })
    } catch (error) {
        if (error instanceof DuplicateTransactionBatchError) {
            throw new DappRequestCodedError(
                EIP5792_ERROR_CODE.duplicateId,
                'A batch with this id was already sent',
            )
        }
        throw error
    }
    runEthereumCallBatch(ctx, chain, batch, deps).catch((error: unknown) => {
        // Left running: the next sync tick resumes it.
        logger.warn('[ethereum] a batch stopped before it settled', {
            batchId: batch.batchId,
            error,
        })
    })
}

/**
 * Runs a batch from the position it reached until it settles or a receipt
 * outlasts the wait. Each call's hash and signed bytes are recorded before it
 * is sent, so a restart rebroadcasts the same bytes rather than signing a
 * second transaction. Resolves with the row as this run left it; a batch already
 * running here, or no longer running, is returned untouched. A run whose write
 * another context beat stops there, leaving the row to that context.
 */
export const runEthereumCallBatch = async (
    ctx: ChainContext,
    chain: EvmChain,
    batch: TransactionBatch,
    deps: CallBatchExecutorDeps = {},
): Promise<TransactionBatch> => {
    if (runningBatches.has(batch.id)) return batch
    runningBatches.add(batch.id)
    try {
        // The caller's row may predate a run that finished since it was read;
        // running from it would redo a settled position and send a call twice.
        const fresh = await getTransactionBatch({ id: batch.id })
        if (!fresh || fresh.outcome !== 'running') return fresh ?? batch
        return await run(ctx, chain, fresh, deps)
    } finally {
        runningBatches.delete(batch.id)
    }
}

const run = async (
    ctx: ChainContext,
    chain: EvmChain,
    batch: TransactionBatch,
    {
        signTransaction = signInBackground,
        whenUnlocked = whenAppUnlocked,
        confirmationTimeoutMs = ETHEREUM_CONFIRMATION_TIMEOUT_MS,
    }: CallBatchExecutorDeps,
): Promise<TransactionBatch> => {
    const { scope } = batch
    // Built on the batch's own network, whichever one is selected by now.
    const batchCtx: ChainContext = { ...ctx, getScope: () => scope }
    const client = createEvmClient(scope, ctx, chain)
    const calls = callsOf(batch)
    let current = batch
    let unsent: Optional<Unsent>
    let sent: Optional<SendResult>
    // Sends this run made: one the node never saw failed before it left the
    // device, and resending or rebuilding it would only fail the same way.
    const attempted = new Set<string>()

    // True also when another context already wrote this identical state, so a
    // stale run is not always caught here: signing is guarded by the sign lock
    // and the re-save in `signNext`, never by this return value alone.
    const save = async (
        txIds: string[],
        position: number,
        outcome: TransactionBatchOutcome,
        signedRaw: Nullable<string> = null,
    ): Promise<boolean> => {
        const didLand = await updateTransactionBatch({
            id: batch.id,
            expected: current,
            txIds,
            signedRaw,
            position,
            outcome,
        })
        if (!didLand) return false
        current = { ...current, txIds, signedRaw, position, outcome }
        // A settled batch signs nothing more, so its review vouches for nothing.
        if (outcome !== 'running') {
            await retireReviewApproval({ token: batch.approvalToken }).catch(
                (error: unknown) => {
                    logger.warn('[ethereum] a batch approval was not retired', {
                        batchId: batch.batchId,
                        error,
                    })
                },
            )
        }
        return true
    }

    const isApprovalExpired = () =>
        Date.now() - batch.createdAt > REVIEW_APPROVAL_TTL_MS

    // Runs under the sender's sign lock. Saving the row as it stands first lands only
    // while no other context has moved it, so a context that waited out an
    // unlock or the lock cannot sign a call another one already signed.
    const signNext = async (
        position: number,
        reached: string[],
    ): Promise<Optional<Unsent>> => {
        if (
            !(await save(current.txIds, position, 'running', current.signedRaw))
        ) {
            return undefined
        }
        let unsigned: UnsignedTransaction
        try {
            unsigned = await buildEthereumSendTransaction(
                batchCtx,
                chain,
                calls[position],
            )
        } catch (error) {
            logger.warn('[ethereum] a batched call could not be built', {
                batchId: batch.batchId,
                position,
                error,
            })
            if (
                toEvmError(error, chain.row.nativeAsset.symbol).metadata
                    .retryable
            ) {
                return undefined
            }
            // A node yet to see the call before this one refuses a call that
            // depends on it, so one refusal is checked again on the next tick.
            const attempt = `${batch.id}:${position}`
            if (!refusedBuilds.has(attempt)) {
                refusedBuilds.add(attempt)
                return undefined
            }
            refusedBuilds.delete(attempt)
            await save(reached, position, 'failed')
            return undefined
        }
        let signed: SignedTransaction
        let nonce: number
        try {
            const { transaction } = readEvmTransaction(unsigned, chain)
            const { maxFeePerGas, gas } = transaction
            nonce = transaction.nonce
            if (await isNonceHeldByAnotherBatch(batch, nonce)) return undefined
            if (maxFeePerGas > ceilingOf(batch)) {
                throw new Error(
                    'The network fee rose past what the batch review allows',
                )
            }
            const gasCeiling = gasCeilingOf(batch, position)
            if (gasCeiling !== undefined && gas > gasCeiling) {
                throw new Error(
                    'The call needs more gas than the batch review allows',
                )
            }
            // The review listed the batch's calls in order, so a call's
            // position in the batch is its place on the review.
            signed = await signTransaction(unsigned, {
                token: batch.approvalToken,
                positions: [position],
            })
        } catch (error) {
            logger.warn('[ethereum] a batched call could not be signed', {
                batchId: batch.batchId,
                position,
                error,
            })
            await save(reached, position, 'failed')
            return undefined
        }
        // The last point where the bytes are certain never to have left the
        // device: once saved, any context may send them. So a nonce that is no
        // longer the next free one after the wait for signing (or that can't be
        // checked) drops them here, and the next tick builds the call again. The
        // node is asked too: a send that has confirmed is no longer an open row.
        const isNonceStillNext = await allocateEthereumNonce({
            client,
            scope,
            sender: getAddress(batch.sender),
        }).then(
            async next =>
                next === nonce &&
                !(await isNonceHeldByAnotherBatch(batch, nonce)),
            () => false,
        )
        if (!isNonceStillNext) return undefined
        // Signing waits behind any request ahead of it in the queue, for as long
        // as that one stays open, and the pipeline auto-approves a native send
        // without reading the approval's age.
        if (isApprovalExpired()) {
            await save(reached, position, 'failed')
            return undefined
        }
        const isSaved = await save(
            [...reached, signed.id],
            position,
            'running',
            bytesToHex(signed.bytes),
        )
        return isSaved
            ? { signed, entry: historyEntryOf(unsigned), isRecorded: false }
            : undefined
    }

    // `deferred`: refused before the node saw it for a wallet-side reason
    // that may pass, so the next tick resends the saved bytes.
    const send = async ({
        signed,
        entry,
        isRecorded,
    }: Unsent): Promise<SendResult> => {
        try {
            await (isRecorded
                ? submitEthereumTransactions(client, [signed.bytes], chain)
                : submitAndRecordEthereumTransactions({
                      client,
                      chain,
                      scope,
                      signedTransactions: [signed.bytes],
                      flow: 'batch',
                      historyEntries: [entry],
                  }))
            return 'sent'
        } catch (error) {
            if (error instanceof SubmissionLedgerUnreadableError) {
                return 'deferred'
            }
            // Anything but a node's refusal may still have landed; the settle reads
            // it. A collision proves only that this attempt sent nothing: another
            // context may have sent the saved bytes.
            return error instanceof SubmissionError &&
                !(error instanceof NonceCollisionError) &&
                error.classification === 'rejected-by-node'
                ? 'refused'
                : 'sent'
        }
    }

    const settle = async (
        txId: string,
        canResend: boolean,
    ): Promise<Verdict> => {
        const hash = txId as Hex
        const attempts = await getSubmissionAttemptsByTxIds({
            scope,
            txIds: [txId],
            statuses: ALL_SUBMISSION_STATUSES,
        })
        if (!(await isTransactionKnownToNode(client, hash))) {
            const isOpen = attempts.some(({ status }) =>
                OPEN_SUBMISSION_STATUSES.includes(status),
            )
            // The reconciler wrote it off as dropped or replaced.
            if (attempts.length > 0 && !isOpen) return 'failed'
            // Recorded but never seen, as after a crash between the ledger
            // write and the send: the same bytes go out again.
            if (canResend) return 'resend'
            // Never signed again, even with no trace of a send: a ledger write is
            // best effort, so nothing proves the first copy stayed here.
            if (attempts.length === 0) return 'failed'
        }
        try {
            const receipt = await client.waitForTransactionReceipt({
                hash,
                timeout: confirmationTimeoutMs,
                checkReplacement: false,
            })
            return receipt.status === 'success' ? 'confirmed' : 'reverted'
        } catch {
            // No receipt yet: settled only once the reconciler has written the
            // attempt off as dropped or replaced.
            const settled = await getSubmissionAttemptsByTxIds({
                scope,
                txIds: [txId],
                statuses: ['failed', 'replaced'],
            })
            return settled.length > 0 ? 'failed' : 'pending'
        }
    }

    while (current.outcome === 'running') {
        const { position } = current
        const reached = current.txIds.slice(0, position)
        const txId = current.txIds[position]

        if (txId === undefined) {
            // Checked here, not left to the signing pipeline: it reads the
            // approval only for calls the chain won't auto-approve, so a
            // transfer would otherwise sign on an approval of any age.
            if (isApprovalExpired()) {
                await save(reached, position, 'failed')
                break
            }
            await whenUnlocked()
            // The lock can be up for any length of time.
            if (isApprovalExpired()) {
                await save(reached, position, 'failed')
                break
            }
            // Not held across the unlock above: the offscreen document never
            // unlocks, and would pin the lock for every context. Per sender, and
            // held until the send is on the ledger: two of its batches building
            // at once would pick the same nonce.
            sent = await withLockIfFree(
                `${SIGN_LOCK_PREFIX}${toScopeKey(scope)}:${getAddress(batch.sender)}`,
                async () => {
                    const next = await signNext(position, reached)
                    return next && send(next)
                },
            )
            if (sent === undefined) break
            continue
        }

        // Not under the sign lock: the batches waiting for these bytes to go out
        // take it on every tick, and could keep them back for good.
        if (unsent?.signed.id === txId) sent = await send(unsent)
        unsent = undefined
        if (sent !== undefined) {
            attempted.add(txId)
            const result = sent
            sent = undefined
            // Nothing reached the node, so failing it is safe; without the cap a
            // ledger that never recovers keeps the dApp's request pending forever.
            if (result === 'deferred' && !isApprovalExpired()) {
                break
            }
            if (result !== 'sent') {
                await save(current.txIds, position, 'failed')
                break
            }
        }

        const saved = savedSignedOf(current, txId)
        const verdict = await settle(
            txId,
            saved !== undefined && !attempted.has(txId),
        )
        if (verdict === 'pending') break
        if (verdict === 'resend') {
            if (!saved) break
            const attempts = await getSubmissionAttemptsByTxIds({
                scope,
                txIds: [txId],
                statuses: ALL_SUBMISSION_STATUSES,
            })
            unsent = {
                signed: saved,
                entry: historyEntryOf(
                    await previewEthereumCall(
                        scope,
                        chain,
                        calls[position],
                        ceilingOf(batch),
                    ),
                ),
                isRecorded: attempts.length > 0,
            }
            continue
        }
        if (verdict === 'reverted' || verdict === 'failed') {
            await save(current.txIds, position, verdict)
            break
        }
        const isLast = position === calls.length - 1
        const isAdvanced = await save(
            current.txIds,
            isLast ? position : position + 1,
            isLast ? 'confirmed' : 'running',
        )
        if (!isAdvanced) break
    }
    return current
}

/**
 * Picks up every batch the chain left running, as after an app restart. Never
 * throws: a sync tick calls it.
 */
export const resumeEthereumCallBatches = async (
    ctx: ChainContext,
    chain: EvmChain,
    deps: CallBatchExecutorDeps = {},
): Promise<void> => {
    try {
        const batches = await getRunningTransactionBatches({
            chainId: chain.row.id,
        })
        await Promise.all(
            batches.map(batch =>
                runEthereumCallBatch(ctx, chain, batch, deps).catch(
                    (error: unknown) => {
                        logger.warn('[ethereum] a batch could not resume', {
                            batchId: batch.batchId,
                            error,
                        })
                    },
                ),
            ),
        )
    } catch (error) {
        logger.warn('[ethereum] running batches could not be read', { error })
    }
}
