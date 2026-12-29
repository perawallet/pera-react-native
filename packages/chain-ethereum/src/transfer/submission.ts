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
    BaseError,
    bytesToHex,
    getAddress,
    keccak256,
    parseTransaction,
    recoverTransactionAddress,
    TransactionNotFoundError,
    type Hex,
    type PublicClient,
    type TransactionSerialized,
} from 'viem'
import { Decimal } from 'decimal.js'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Database } from '@perawallet/wallet-core-database'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    logger,
    toError,
    type Optional,
    type Maybe,
} from '@perawallet/wallet-core-shared'
import {
    getSubmissionAttemptsAtNonce,
    markSubmissionUnknown,
    OPEN_SUBMISSION_STATUSES,
    recordSubmissionAttempt,
    resolveSubmissionAttempt,
    SubmissionError,
    TransportError,
    type SubmissionAttempt,
    type IntentKey,
    type SubmissionFlow,
    type SubmissionHistoryEntry,
} from '@perawallet/wallet-core-signing'
import {
    EvmError,
    EvmErrorCode,
    evmErrorCodeOf,
    toEvmError,
} from '../blockchain/errors'
import { leavesOutcomeOpen } from '../blockchain/utils/evmHttpTransport'
import {
    hasNodeVerdict,
    isAfterUnconfirmedAttempt,
} from '../blockchain/utils/nodeVerdict'
import type { EvmChain } from '../chains/types'
import { readDecodedCallSummary } from '../history/decoded-call-summary'
import { predictedBalanceChangesOf } from '../simulation/predictions'
import { SURCHARGE_HEADROOM, readEvmSurcharge } from './fees'
import { meetsReplacementBump, readReplaceableTransaction } from './replacement'

// Nodes word a resend of a pooled transaction differently; Anvil says
// "transaction already imported".
const ALREADY_KNOWN =
    /already known|\bknown transaction|alreadyknown|already imported/i

// How long a receipt is awaited before the reconciler is left to settle the send.
export const ETHEREUM_CONFIRMATION_TIMEOUT_MS = 3 * 60_000

// Codes that say nothing about the transaction. A relayed refusal stays out of
// them only when `toEvmError` recognises it, and never under a rate limit.
const UNJUDGED_CODES: readonly EvmErrorCode[] = [
    EvmErrorCode.TIMEOUT,
    EvmErrorCode.NETWORK_UNREACHABLE,
    EvmErrorCode.RATE_LIMITED,
    EvmErrorCode.UNKNOWN,
]

/** Throws `EvmError(REVERTED)` for a transaction that failed on chain. */
export const waitForEvmReceipt = async (
    client: PublicClient,
    hash: Hex,
    timeout: number,
): Promise<void> => {
    const receipt = await client.waitForTransactionReceipt({
        hash,
        timeout,
        checkReplacement: false,
    })
    if (receipt.status === 'reverted') {
        throw new EvmError(EvmErrorCode.REVERTED)
    }
}

/** Resolves false only when the node says it has no such transaction. */
export const isTransactionKnownToNode = async (
    client: PublicClient,
    hash: Hex,
): Promise<boolean> => {
    try {
        await client.getTransaction({ hash })
        return true
    } catch (error) {
        if (error instanceof TransactionNotFoundError) return false
        throw error
    }
}

const messageOf = (error: unknown): string =>
    error instanceof BaseError
        ? `${error.shortMessage}\n${error.details}`
        : String(error)

// A resend after a lost response that already landed reads "nonce too low"
// while the node still returns our hash.
const isAccepted = async (
    client: PublicClient,
    hash: Hex,
    error: unknown,
): Promise<boolean> => {
    if (ALREADY_KNOWN.test(messageOf(error))) return true
    return (
        evmErrorCodeOf(error) === EvmErrorCode.NONCE_TOO_LOW &&
        (await isTransactionKnownToNode(client, hash))
    )
}

/**
 * The only path to `eth_sendRawTransaction`. Sends in order and resolves with
 * `keccak256(bytes)` per transaction; records nothing.
 */
export const submitEthereumTransactions = async (
    client: PublicClient,
    signedTransactions: readonly Uint8Array[],
    chain: EvmChain,
): Promise<string[]> => {
    const hashes: string[] = []
    for (const bytes of signedTransactions) {
        const serializedTransaction = bytesToHex(bytes)
        const hash = keccak256(serializedTransaction)
        try {
            await client.sendRawTransaction({ serializedTransaction })
        } catch (error) {
            let accepted = false
            let hasLookupFailed = false
            let classification: 'rejected-by-node' | 'unknown-outcome' =
                hasNodeVerdict(error) ? 'rejected-by-node' : 'unknown-outcome'
            try {
                accepted = await isAccepted(client, hash, error)
            } catch {
                classification = 'unknown-outcome'
                hasLookupFailed = true
            }
            if (!accepted) {
                const nodeError = toEvmError(
                    error,
                    chain.row.nativeAsset.symbol,
                )
                throw new SubmissionError([hash], classification, nodeError, {
                    isUnanswered:
                        classification === 'unknown-outcome' &&
                        (hasLookupFailed ||
                            isAfterUnconfirmedAttempt(error) ||
                            (leavesOutcomeOpen(error) &&
                                UNJUDGED_CODES.includes(nodeError.code))),
                })
            }
        }
        hashes.push(hash)
    }
    return hashes
}

export type SubmitAndRecordEthereumTransactionsParams = {
    client: PublicClient
    chain: EvmChain
    scope: ChainScope
    signedTransactions: readonly Uint8Array[]
    flow: SubmissionFlow
    intentKey?: IntentKey
    /** Index-aligned with `signedTransactions`; a transaction without one is left out of history. */
    historyEntries: readonly SubmissionHistoryEntry[]
    /** The pending send the wallet's own speed-up or cancel re-prices; nothing else may replace a send at a held nonce. */
    replacesTxId?: string
    db?: Database
}

// Wei: gas limit x max fee per gas plus what the chain charges on top of gas,
// the most the transaction can be charged. The surcharge carries the headroom the quote reserves:
// the L1 fee is priced again at inclusion, so a pending send holds back what its own quote did.
// The signing adapter signs EIP-1559 only, so there is no legacy gasPrice.
const maxFeeOf = (
    { gas, maxFeePerGas }: ReturnType<typeof parseTransaction>,
    surcharge: bigint,
): Optional<Decimal> =>
    gas === undefined || maxFeePerGas === undefined
        ? undefined
        : new Decimal(
              (gas * maxFeePerGas + SURCHARGE_HEADROOM * surcharge).toString(),
          )

// The newest open attempt of the sender at this nonce under another hash; a
// transport retry of the same bytes shares the hash, so it replaces nothing.
const findReplacedAttempt = async (
    db: Optional<Database>,
    scope: ChainScope,
    sender: string,
    nonce: number,
    hash: string,
): Promise<Optional<SubmissionAttempt>> => {
    const open = await getSubmissionAttemptsAtNonce({
        db,
        scope,
        sender,
        nonce,
        statuses: OPEN_SUBMISSION_STATUSES,
    })
    return open.filter(attempt => attempt.txIds[0] !== hash).at(-1)
}

// Refused before the node sees it, so the bytes are provably not on chain.
const underpricedReplacement = (hash: string) =>
    new SubmissionError(
        [hash],
        'rejected-by-node',
        new EvmError(EvmErrorCode.REPLACEMENT_UNDERPRICED),
    )

const isUnderpricedReplacement = (
    replaced: Optional<SubmissionAttempt>,
    parsed: ReturnType<typeof parseTransaction>,
): boolean => {
    const original =
        replaced?.rawTransaction != null
            ? readReplaceableTransaction(replaced.rawTransaction)
            : null
    if (!original) return false
    const { maxFeePerGas, maxPriorityFeePerGas } = parsed
    return (
        maxFeePerGas === undefined ||
        maxPriorityFeePerGas === undefined ||
        !meetsReplacementBump(original, { maxFeePerGas, maxPriorityFeePerGas })
    )
}

// "nonce too low" on a replacement means the transaction it re-priced, or one
// at the same nonce, confirmed first.
const asReplacementOutcome = (error: unknown): unknown =>
    error instanceof SubmissionError &&
    error.classification === 'rejected-by-node' &&
    evmErrorCodeOf(error.nodeError) === EvmErrorCode.NONCE_TOO_LOW
        ? new SubmissionError(
              error.txIds,
              error.classification,
              new EvmError(
                  EvmErrorCode.REPLACED_TRANSACTION_CONFIRMED,
                  {},
                  error.nodeError,
              ),
          )
        : error

const bestEffort = async (label: string, write: () => Promise<unknown>) => {
    try {
        await write()
    } catch (error) {
        logger.warn('Ethereum submission ledger step failed', {
            step: label,
            error,
        })
    }
}

// Priced from the signed bytes, so it is the oracle's answer for the transaction sent.
const readSurchargeOfSigned = async (
    client: PublicClient,
    chain: EvmChain,
    serializedTransaction: TransactionSerialized,
): Promise<bigint> => {
    if (chain.row.fee.kind !== 'eip1559-op-stack') return 0n
    try {
        const transaction = readReplaceableTransaction(serializedTransaction)
        if (!transaction) return 0n
        return await readEvmSurcharge(client, chain, transaction)
    } catch (error) {
        logger.warn('Ethereum surcharge read failed', { error })
        return 0n
    }
}

const isSameAddress = (a: Maybe<string>, b: string): boolean =>
    a != null && getAddress(a) === getAddress(b)

// Two sends built before either was recorded pick the same nonce, and the
// second would replace the first, leaving its dApp a hash that never mines.
// A speed-up resends the original's call and a cancel sends nothing to the
// sender; any other transaction at a held nonce is that collision. The shape
// alone proves nothing: a dApp can ask for a zero-value self-send, and a gap
// fill is cancel-shaped, so only a replacement naming the held send may replace.
const isNonceCollision = (
    replaced: Optional<SubmissionAttempt>,
    parsed: ReturnType<typeof parseTransaction>,
    sender: string,
    replacesTxId: Optional<string>,
): boolean => {
    if (!replaced) return false
    if (replacesTxId === undefined || !replaced.txIds.includes(replacesTxId)) {
        return true
    }
    const original =
        replaced.rawTransaction != null
            ? readReplaceableTransaction(replaced.rawTransaction)
            : null
    if (!original) return true
    const value = parsed.value ?? 0n
    const data = (parsed.data ?? '0x').toLowerCase()
    const isSpeedUp =
        (original.to == null
            ? parsed.to == null
            : isSameAddress(parsed.to, original.to)) &&
        value === (original.value ?? 0n) &&
        data === (original.data ?? '0x').toLowerCase()
    const isCancel =
        isSameAddress(parsed.to, sender) && value === 0n && data === '0x'
    return !isSpeedUp && !isCancel
}

/** The entry the send's build put on its unsigned transaction, read back from the signed bytes. */
export const historyEntryOfSigned = async (
    serializedTransaction: TransactionSerialized,
    chain: EvmChain,
    scope: ChainScope,
): Promise<SubmissionHistoryEntry> => {
    const { to, value, data } = parseTransaction(serializedTransaction)
    const from = await recoverTransactionAddress({ serializedTransaction })
    return {
        summary: await readDecodedCallSummary(
            {
                from,
                to: to == null ? undefined : getAddress(to),
                value: value ?? 0n,
                data: data ?? '0x',
            },
            chain,
            scope,
            getProvider().chains.capabilities(chain.row.id).contractDecoding,
        ),
        chainData: { family: 'evm' },
    }
}

// A dApp call's decoded summary names the action but at most the ETH it sends;
// the review's simulation also has what comes back, so History shows that
// while the call is pending. A transfer or approval keeps its own amount.
const withPrediction = (
    entry: SubmissionHistoryEntry,
    scope: ChainScope,
    sender: string,
    { to, value, data }: ReturnType<typeof parseTransaction>,
): SubmissionHistoryEntry => {
    const { summary } = entry
    if (
        to == null ||
        summary.kind !== 'contract-call' ||
        summary.balanceChanges
    ) {
        return entry
    }
    const predictedBalanceChanges = predictedBalanceChangesOf(scope, {
        from: sender,
        to,
        value: new Decimal((value ?? 0n).toString()),
        data: data ?? '0x',
    })
    return predictedBalanceChanges
        ? { ...entry, predictedBalanceChanges }
        : entry
}

/** Refused before broadcast: the ledger read may pass on a retry, and nothing reached the node. */
export class SubmissionLedgerUnreadableError extends TransportError {
    constructor(originalError?: Error) {
        super('submission ledger read failed', originalError)
        this.name = 'SubmissionLedgerUnreadableError'
    }
}

/** Refused before broadcast: another open send holds the nonce. Says nothing about an earlier send of the same bytes. */
export class NonceCollisionError extends SubmissionError {}

/**
 * Writes each transaction's ledger row before sending it, so a send that gets
 * no answer still holds its nonce. A ledger write failure never blocks the
 * send; a failed read of the nonce's open rows refuses it unsent with a
 * retryable `SubmissionLedgerUnreadableError`. A speed-up or cancel naming the
 * open attempt that holds its nonce replaces it: the row links the two, and one that doesn't
 * outbid the original by the node's minimum bump is refused without being
 * sent. Any other send at a held nonce is refused the same way. On an
 * OP-stack chain the recorded max fee includes the oracle's fee for the
 * signed bytes, or gas alone when that read fails.
 */
export const submitAndRecordEthereumTransactions = async ({
    client,
    chain,
    scope,
    signedTransactions,
    flow,
    intentKey,
    historyEntries,
    replacesTxId,
    db,
}: SubmitAndRecordEthereumTransactionsParams): Promise<string[]> => {
    const txIds: string[] = []
    for (const [index, bytes] of signedTransactions.entries()) {
        const serializedTransaction = bytesToHex(bytes) as TransactionSerialized
        const parsed = parseTransaction(serializedTransaction)
        const { nonce } = parsed
        const entry = historyEntries[index]
        const sender = await recoverTransactionAddress({
            serializedTransaction,
        })
        const hash = keccak256(serializedTransaction)
        // Awaited before the lookup: a network hop between lookup and record lets
        // an overlapping send at the same nonce slip past the collision check.
        const surcharge = await readSurchargeOfSigned(
            client,
            chain,
            serializedTransaction,
        )
        // Not best-effort: an unread ledger skips the collision and bump
        // guards, and two sends at one nonce would replace each other.
        const replaced =
            nonce === undefined
                ? undefined
                : await findReplacedAttempt(
                      db,
                      scope,
                      sender,
                      nonce,
                      hash,
                  ).catch((error: unknown) => {
                      throw new SubmissionLedgerUnreadableError(toError(error))
                  })
        if (isNonceCollision(replaced, parsed, sender, replacesTxId)) {
            throw new NonceCollisionError(
                [hash],
                'rejected-by-node',
                new EvmError(EvmErrorCode.NONCE_TOO_LOW, {
                    symbol: chain.row.nativeAsset.symbol,
                }),
            )
        }
        if (isUnderpricedReplacement(replaced, parsed)) {
            throw underpricedReplacement(hash)
        }
        const fee = maxFeeOf(parsed, surcharge)
        const predicted = entry && withPrediction(entry, scope, sender, parsed)
        let attemptId: Optional<string>
        await bestEffort('record', async () => {
            attemptId = await recordSubmissionAttempt({
                db,
                scope,
                txIds: [hash],
                flow,
                intentKey,
                sender,
                nonce,
                maxFee: fee,
                historyEntry: predicted && {
                    ...predicted,
                    ...(fee && { fee }),
                },
                rawTransaction: serializedTransaction,
                replacesAttemptId: replaced?.id,
                chainData: { family: 'evm' },
            })
        })
        try {
            txIds.push(
                ...(await submitEthereumTransactions(client, [bytes], chain)),
            )
        } catch (caught) {
            const error = replaced ? asReplacementOutcome(caught) : caught
            const id = attemptId
            if (id !== undefined) {
                await bestEffort('settle', () =>
                    error instanceof SubmissionError &&
                    error.classification === 'rejected-by-node'
                        ? resolveSubmissionAttempt({ db, id, status: 'failed' })
                        : markSubmissionUnknown({ db, id }),
                )
            }
            throw error
        }
    }
    return txIds
}
