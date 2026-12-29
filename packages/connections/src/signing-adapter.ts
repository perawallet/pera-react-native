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

import { useEffect, useMemo, useRef } from 'react'
import type {
    ChainId,
    ChainScope,
    NetworkId,
    SignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import { getSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    generateOrderedUniqueId,
    isRetryableError,
    logger,
    toError,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    MAX_DATA_SIGN_REQUESTS,
    canSignMessage,
    isFeeAdjustmentDeliveryError,
    isSignRequestPastApproval,
    isSignRequestPending,
    isUnknownOutcomeError,
    messageSignerChainAdapters,
    useSigningRequest,
    type AuthDataSignRequest,
    type AuthDataSignableData,
    type ArbitraryDataSignRequest,
    type MessageSignRequest,
    type PeraArbitraryDataMessage,
    type PeraArbitraryDataSignResult,
    type RejectReason,
    type SignRequest,
    type UnsignedTransactionSignRequest,
} from '@perawallet/wallet-core-signing'
import type {
    ConnectionId,
    ConnectionPeer,
} from '@perawallet/wallet-extension-connections'
import {
    authorityOf,
    chainAccountOf,
    findAccountByAddressOn,
    useAllAccounts,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    DappRequestRejectedError,
    PendingRequestCapacityError,
    dappRequestChainAdapters,
    type EnqueueTransactionSigning,
} from './dappRequest'
import { pendingCapacityBreach } from './capacity'
import { ConnectionsError, DappRequestExplainedError } from './errors'
import type {
    ConnectionErrorScope,
    DappMessageRequest,
    InboundMessage,
    MessageOperationType,
    WalletOperationResult,
} from './models'
import type { ConnectionRegistry } from './registry'

/**
 * The mounted chain's transaction-signing enqueue. Keyed by chain rather than compared against the message's chain, so shared
 * code never branches on a chain id: a message for an unmounted chain simply
 * finds no entry.
 */
export type ChainTransactionSigning = ReadonlyMap<
    ChainId,
    EnqueueTransactionSigning
>

type RequestMessage = Extract<InboundMessage, { kind: 'request' }>
type ExpiredMessage = Extract<InboundMessage, { kind: 'request-expired' }>

/**
 * One request the pipeline is holding open for the user. `request` is null
 * while the chain's signing enqueue is still pending; an expiry or close
 * landing in that window marks the entry and the enqueue's continuation withdraws.
 * A network-switch prompt has no sign request, so it carries `dismiss` instead.
 */
type PendingRequest = {
    connectionId: ConnectionId
    request: Nullable<SignRequest>
    dismiss?: () => void
    isWithdrawn: boolean
    reject: RequestMessage['reject']
    /**
     * Set once the request's transaction went out, until the peer has this
     * answer: signing a re-delivered copy would send it a second time.
     */
    submitted?: WalletOperationResult
}

export type PendingRequestLedger = Map<string, PendingRequest>

const requestKey = (message: {
    connectionId: string
    correlationId: string
}): string => `${message.connectionId}\u0000${message.correlationId}`

const trackRequest = (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
    request: Nullable<SignRequest>,
    dismiss?: () => void,
): void => {
    deps.pendingRequests.set(requestKey(message), {
        connectionId: message.connectionId,
        request,
        dismiss,
        isWithdrawn: false,
        reject: message.reject,
    })
}

const forgetRequest = (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
): void => {
    deps.pendingRequests.delete(requestKey(message))
}

const isSubmitted = (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
): boolean =>
    deps.pendingRequests.get(requestKey(message))?.submitted !== undefined

/** Answers for a transaction that is out, remembering it until the peer has the answer. */
const answerSubmitted = async (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
    submitted: WalletOperationResult,
): Promise<void> => {
    const key = requestKey(message)
    deps.pendingRequests.set(key, {
        connectionId: message.connectionId,
        request: null,
        isWithdrawn: false,
        reject: message.reject,
        ...deps.pendingRequests.get(key),
        submitted,
    })
    await message.respond(submitted)
    forgetRequest(deps, message)
}

/** The async enqueue settled: hand over the request, or honour an expiry or close that beat it. */
const settleTrackedRequest = (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
    request: Nullable<SignRequest>,
): void => {
    const key = requestKey(message)
    const entry = deps.pendingRequests.get(key)
    if (!request || !entry) {
        deps.pendingRequests.delete(key)
        return
    }
    if (entry.isWithdrawn) {
        deps.pendingRequests.delete(key)
        deps.removeSignRequest(request)
        return
    }
    entry.request = request
}

// An approved request is left to finish: a send-transaction broadcast goes out
// regardless, and its answer simply fails against the gone peer.
const withdrawTrackedRequest = (
    deps: EnqueueInboundRequestDeps,
    key: string,
    entry: PendingRequest,
): void => {
    if (entry.submitted) {
        deps.pendingRequests.delete(key)
        return
    }
    if (entry.dismiss) {
        deps.pendingRequests.delete(key)
        entry.dismiss()
        return
    }
    if (!entry.request) {
        entry.isWithdrawn = true
        return
    }
    if (deps.isSignRequestPastApproval(entry.request.id)) return
    deps.pendingRequests.delete(key)
    deps.removeSignRequest(entry.request)
}

// Not reported here: the handler that saw the expiry owns the user-facing
// error. An unknown key is a request already answered or refused.
const withdrawExpiredRequest = (
    message: ExpiredMessage,
    deps: EnqueueInboundRequestDeps,
): void => {
    const key = requestKey(message)
    const entry = deps.pendingRequests.get(key)
    if (entry) withdrawTrackedRequest(deps, key, entry)
}

const declineWithdrawnRequest = (
    message: { connectionId: ConnectionId; correlationId: string },
    deps: EnqueueInboundRequestDeps,
): void => {
    const key = requestKey(message)
    const entry = deps.pendingRequests.get(key)
    if (!entry || entry.submitted) return
    if (entry.request && deps.isSignRequestPastApproval(entry.request.id)) {
        return
    }
    withdrawTrackedRequest(deps, key, entry)
    entry.reject(new DappRequestRejectedError()).catch((error: unknown) => {
        logger.warn('[connections] declining a withdrawn request failed', {
            connectionId: message.connectionId,
            error,
        })
    })
}

const withdrawClosedConnection = (
    connectionId: ConnectionId,
    deps: EnqueueInboundRequestDeps,
): void => {
    for (const [key, entry] of deps.pendingRequests) {
        if (entry.connectionId === connectionId) {
            withdrawTrackedRequest(deps, key, entry)
        }
    }
}

/**
 * The connection of every request still open. A request can leave the queue
 * without an answer (the sheet's dismiss removes it directly), so its entry is
 * dropped here rather than held against its connection's cap for good.
 */
const openRequestConnections = (deps: EnqueueInboundRequestDeps): string[] => {
    for (const [key, entry] of deps.pendingRequests) {
        if (
            !entry.submitted &&
            entry.request &&
            !deps.isSignRequestPending(entry.request.id)
        ) {
            deps.pendingRequests.delete(key)
        }
    }
    return [...deps.pendingRequests.values()]
        .filter(entry => !entry.submitted)
        .map(entry => entry.connectionId)
}

/** Where a failure the user should hear about goes; the registry's channel on mobile. */
export type ConnectionErrorReporter = (
    error: Error,
    scope: ConnectionErrorScope,
) => void

/**
 * A failed reject delivery has nowhere to propagate (the contract returns
 * `void`) and un-caught it red-boxes React Native. The sync `try` covers a
 * `reject` that throws before its first `await`, inside the handler's listener.
 */
const rejectInBackground = (message: RequestMessage, error: Error): void => {
    const onFailure = (deliveryError: unknown): void => {
        logger.warn('[connections] reject delivery failed', {
            connectionId: message.connectionId,
            error: deliveryError,
        })
    }
    try {
        message.reject(error).catch(onFailure)
    } catch (syncError) {
        onFailure(syncError)
    }
}

/**
 * Answers the peer AND tells the user. Everything that refuses a request
 * before signing goes through here; a user reject and a soft reject do not.
 */
const declineRequest = (
    message: RequestMessage,
    error: Error,
    onError?: ConnectionErrorReporter,
): void => {
    onError?.(error, { connectionId: message.connectionId })
    rejectInBackground(message, error)
}

// A request withdrawn while it was being enqueued has had its answer (a
// decline, or none for an expiry); a later failure must not answer it again.
const declineUnlessWithdrawn = (
    deps: EnqueueInboundRequestDeps,
    message: RequestMessage,
    error: Error,
    onError?: ConnectionErrorReporter,
): void => {
    const isWithdrawn =
        deps.pendingRequests.get(requestKey(message))?.isWithdrawn ?? false
    forgetRequest(deps, message)
    if (!isWithdrawn) declineRequest(message, error, onError)
}

/**
 * A retryable failure is the signing machine's to retry, and the request has a
 * single answer: rejecting the peer here consumes it, so the user's RETRY would
 * fail `already-answered` against a dApp that has already given up. Nor is it
 * reported, since the RETRY sheet is the surface; the fee-adjusted delivery
 * failure is the exception, because only its toast tells the user the dApp may
 * not accept the higher fees. Returns whether the request is finished with.
 */
const failRequest = (
    message: RequestMessage,
    error: Error,
    onError?: ConnectionErrorReporter,
): boolean => {
    const isRetryable = isRetryableError(error)
    if (!isRetryable || isFeeAdjustmentDeliveryError(error)) {
        onError?.(error, { connectionId: message.connectionId })
    }
    if (isRetryable) return false
    rejectInBackground(message, error)
    return true
}

/**
 * The multisig sync-flow handoff persists a JSON-RPC id so a relaunched app can
 * answer the dApp without the enqueue closures. `correlationId` is opaque by
 * contract, so a handler whose ids are not plain integers (WalletConnect v1's
 * are) simply gets no post-kill delivery rather than a NaN one.
 */
const handoffPayloadId = (correlationId: string): Optional<number> => {
    if (!/^\d+$/.test(correlationId)) return undefined
    const parsed = Number(correlationId)
    return Number.isSafeInteger(parsed) ? parsed : undefined
}

type DataSignPayload =
    | Pick<AuthDataSignRequest, 'type' | 'authData' | 'metadata'>
    | Pick<ArbitraryDataSignRequest, 'type' | 'data'>

const requestLifecycle = (
    message: RequestMessage,
    deps: EnqueueInboundRequestDeps,
    getSignRequest: () => SignRequest,
): Pick<MessageSignRequest, 'reject' | 'error'> => ({
    reject: async (reason: RejectReason = { kind: 'user' }) => {
        if (isSubmitted(deps, message)) return
        forgetRequest(deps, message)
        if (reason.kind === 'softReject') {
            await message.reject(reason.error)
            deps.removeSignRequest(getSignRequest())
            return
        }
        rejectInBackground(message, new DappRequestRejectedError())
    },
    error: async (error: Error) => {
        if (failRequest(message, error, deps.onError)) {
            forgetRequest(deps, message)
            deps.removeSignRequest(getSignRequest())
        }
    },
})

// ARC-60 and legacy arbitrary-data requests share one wire answer.
const enqueueDataSignRequest = (
    message: RequestMessage,
    payload: DataSignPayload,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { addSignRequest } = deps
    const signRequest: AuthDataSignRequest | ArbitraryDataSignRequest = {
        ...payload,
        id: generateOrderedUniqueId(),
        chainId: message.chainId,
        transport: 'callback',
        sourceType: message.sourceType,
        transportId: message.connectionId,
        sourceMetadata: message.peer,
        verifiedOrigin: message.verifiedOrigin,
        approve: async (signed: PeraArbitraryDataSignResult[]) => {
            await message.respond({
                type: 'sign-data',
                signatures: signed.map(item => item.signature),
            })
            forgetRequest(deps, message)
        },
        ...requestLifecycle(message, deps, () => signRequest),
    }
    addSignRequest(signRequest)
    trackRequest(deps, message, signRequest)
}

// The chain's `plan` runs once here so a payload it refuses (a malformed
// document, one bound to another network) never reaches a review.
const enqueueMessageRequest = (
    message: RequestMessage,
    type: MessageOperationType,
    request: DappMessageRequest,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { accounts, addSignRequest, onError } = deps
    const { chainId } = message
    const scope = getSelectedScope(chainId)
    const kind = type === 'sign-typed-data' ? 'typedData' : 'message'

    // A session account can leave the wallet after the session was approved.
    const account = findAccountByAddressOn(accounts, chainId, request.signer)
    if (!account) {
        declineRequest(
            message,
            new ConnectionsError(
                'unauthorized-account',
                'The signer is not an account of this wallet',
            ),
            onError,
        )
        return
    }
    if (!canSignMessage(chainId, account, kind)) {
        declineRequest(
            message,
            new ConnectionsError(
                'unsupported-operation',
                'The signer cannot sign messages',
            ),
            onError,
        )
        return
    }

    const messageRequest = { ...request, scope }
    try {
        messageSignerChainAdapters
            .get(chainId)
            .plan(messageRequest, { account, accounts })
    } catch (error) {
        declineRequest(
            message,
            new ConnectionsError(
                'invalid-payload',
                toError(error).message,
                toError(error),
            ),
            onError,
        )
        return
    }

    const signRequest: MessageSignRequest = {
        id: generateOrderedUniqueId(),
        type: 'message',
        message: messageRequest,
        transport: 'callback',
        sourceType: message.sourceType,
        transportId: message.connectionId,
        sourceMetadata: message.peer,
        verifiedOrigin: message.verifiedOrigin,
        approve: async signed => {
            await message.respond({
                type,
                signature: signed.signature.bytes,
            })
            forgetRequest(deps, message)
        },
        ...requestLifecycle(message, deps, () => signRequest),
    }
    addSignRequest(signRequest)
    trackRequest(deps, message, signRequest)
}

/**
 * use-wallet v5 dApps set the ARC-60 signer to the connected account's auth
 * address, which is never in `authorizedAccounts` itself, so the rekey hop is
 * accepted here; the pipeline's sign-in validation re-checks the binding.
 */
const isArc60AuthorizedSigner = (
    signer: string,
    authorizedAccounts: string[],
    accounts: WalletAccount[],
    scope: ChainScope,
): boolean =>
    authorizedAccounts.includes(signer) ||
    accounts.some(account => {
        const address = chainAccountOf(account, scope.chainId)?.address
        return (
            authorityOf(account, scope) === signer &&
            address !== undefined &&
            authorizedAccounts.includes(address)
        )
    })

// Auth-data deep validation (scope, domain binding, sign-in message) is not
// repeated here; the signing pipeline runs it for every request regardless of
// transport.
const enqueueArc60Request = (
    message: RequestMessage,
    payload: AuthDataSignableData,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { accounts, onError } = deps
    const { authData, metadata } = payload
    const { signer } = authData

    if (
        !isArc60AuthorizedSigner(
            signer,
            message.authorizedAccounts,
            accounts,
            getSelectedScope(message.chainId),
        )
    ) {
        declineRequest(message, new Error('Invalid signer'), onError)
        return
    }

    // The sign-in names its own subject, which the grant must cover: the
    // signer check alone admits any account rekeyed to a granted key. A body
    // that doesn't parse is left to the pipeline, which refuses it.
    const parsed = messageSignerChainAdapters
        .get(message.chainId)
        .authData?.parseAuthDataForDisplay(authData.data, metadata.encoding)
    if (
        parsed?.type === 'siwx' &&
        !message.authorizedAccounts.includes(parsed.siwx.address)
    ) {
        declineRequest(message, new Error('Invalid signer'), onError)
        return
    }

    const account = findAccountByAddressOn(accounts, message.chainId, signer)
    // Account-local: an ARC-60 signature verifies against the signer's own
    // key, so a keyless rekeyed signer is refused rather than signed for by
    // its auth account. Watch and multisig accounts fail it too.
    if (!account || !canSignMessage(message.chainId, account, 'authData')) {
        declineRequest(
            message,
            new ConnectionsError(
                'signer-cannot-sign-data',
                'Signer cannot sign ARC-60 payloads',
            ),
            onError,
        )
        return
    }

    enqueueDataSignRequest(
        message,
        { type: 'auth-data', authData, metadata },
        deps,
    )
}

// Chain id is out of scope: a v1 wire concept only the legacy v1 hook path
// checked per item, and nothing downstream of here reads `item.chainId`.
const legacyDataItemViolation = (
    chainId: ChainId,
    item: PeraArbitraryDataMessage,
    authorizedAccounts: string[],
    accounts: WalletAccount[],
): Nullable<Error> => {
    if (!authorizedAccounts.includes(item.signer)) {
        return new Error('Invalid signer')
    }
    const account = findAccountByAddressOn(accounts, chainId, item.signer)
    if (!account || !canSignMessage(chainId, account, 'arbitraryData')) {
        return new ConnectionsError(
            'signer-cannot-sign-data',
            'Signer cannot sign arbitrary data',
        )
    }
    if (!item.data) {
        return new Error('Data is missing')
    }
    return null
}

const enqueueLegacyDataRequest = (
    message: RequestMessage,
    items: PeraArbitraryDataMessage[],
    deps: EnqueueInboundRequestDeps,
): void => {
    const { accounts, onError } = deps
    if (items.length === 0) {
        declineRequest(message, new Error('Invalid data found'), onError)
        return
    }
    if (items.length > MAX_DATA_SIGN_REQUESTS) {
        declineRequest(
            message,
            new Error('Too many sign requests found'),
            onError,
        )
        return
    }
    for (const item of items) {
        const violation = legacyDataItemViolation(
            message.chainId,
            item,
            message.authorizedAccounts,
            accounts,
        )
        if (violation) {
            declineRequest(message, violation, onError)
            return
        }
    }

    enqueueDataSignRequest(
        message,
        { type: 'arbitrary-data', data: items },
        deps,
    )
}

// ARC-60 payloads are objects and the legacy shape is an array; Array.isArray is the whole discriminator.
const enqueueSignDataRequest = (
    message: RequestMessage,
    payload: AuthDataSignableData | PeraArbitraryDataMessage[],
    deps: EnqueueInboundRequestDeps,
): void => {
    if (Array.isArray(payload)) {
        enqueueLegacyDataRequest(message, payload, deps)
        return
    }
    enqueueArc60Request(message, payload, deps)
}

// The wallet builds the transaction from the dApp's request, so the user is
// shown the wallet's own priced transaction rather than the dApp's claim.
const enqueueSendTransactionRequest = (
    message: RequestMessage,
    request: unknown,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { addSignRequest, onError } = deps
    const sending = dappRequestChainAdapters.get(
        message.chainId,
    ).sendTransaction
    if (!sending) {
        declineRequest(
            message,
            new Error(`${message.chainId} sends no transaction for a dApp`),
            onError,
        )
        return
    }

    trackRequest(deps, message, null)
    Promise.resolve()
        .then(() => sending.build(request))
        .then(
            transaction => {
                // An expiry or close while the chain built the transaction: the peer no longer takes an answer.
                if (
                    deps.pendingRequests.get(requestKey(message))?.isWithdrawn
                ) {
                    forgetRequest(deps, message)
                    return
                }
                const { submitSignedSend } = deps
                let isHandedOff = false
                // Once handed off, the receiver answers the peer; nothing here
                // may decline it again.
                const lifecycleMessage: RequestMessage = {
                    ...message,
                    reject: error =>
                        isHandedOff ? Promise.resolve() : message.reject(error),
                }
                const lifecycle = requestLifecycle(
                    lifecycleMessage,
                    deps,
                    () => signRequest,
                )
                const answerWithTxId = (
                    txId: string,
                    details?: { isUnconfirmed: true },
                ): Promise<void> =>
                    answerSubmitted(deps, message, {
                        type: 'send-transaction',
                        txId,
                        ...details,
                    })
                const signRequest: UnsignedTransactionSignRequest = {
                    id: generateOrderedUniqueId(),
                    type: 'transactions',
                    // `network` routes an external source to the chain's
                    // broadcaster, which answers through `approve` once the
                    // transaction is submitted; `callback` only signs.
                    transport: submitSignedSend ? 'callback' : 'network',
                    sourceType: message.sourceType,
                    transportId: message.connectionId,
                    sourceMetadata: message.peer,
                    verifiedOrigin: message.verifiedOrigin,
                    txs: [transaction],
                    approve: submitSignedSend
                        ? async signed => {
                              const outcome = await submitSignedSend(
                                  signed.filter(
                                      (tx): tx is SignedTransaction => !!tx,
                                  ),
                              )
                              isHandedOff = true
                              forgetRequest(deps, message)
                              if (outcome.status === 'failed') {
                                  onError?.(outcome.error, {
                                      connectionId: message.connectionId,
                                  })
                              }
                          }
                        : async (_signed, submission) => {
                              const txId = submission?.txIds[0]
                              if (txId === undefined) {
                                  throw new Error(
                                      'The transaction was approved without being submitted',
                                  )
                              }
                              await answerWithTxId(txId)
                          },
                    ...lifecycle,
                    // A dApp told no could ask for a second transfer while
                    // the first still lands, so it gets the hash to follow.
                    error: async error => {
                        if (!isUnknownOutcomeError(error)) {
                            await lifecycle.error?.(error)
                            return
                        }
                        const txId = error.txIds[0]
                        if (txId === undefined) {
                            forgetRequest(deps, message)
                            rejectInBackground(lifecycleMessage, error)
                            return
                        }
                        await answerWithTxId(txId, {
                            isUnconfirmed: true,
                        }).catch((deliveryError: unknown) => {
                            logger.warn(
                                '[connections] answering an unconfirmed send failed',
                                {
                                    connectionId: message.connectionId,
                                    error: deliveryError,
                                },
                            )
                        })
                    },
                }
                addSignRequest(signRequest)
                settleTrackedRequest(deps, message, signRequest)
            },
            (error: unknown) => {
                declineUnlessWithdrawn(deps, message, toError(error), onError)
            },
        )
}

// Only the first transaction is signed by the review; the chain builds, signs
// and sends each following one itself once the one before it has landed.
const enqueueSendBatchRequest = (
    message: RequestMessage,
    request: unknown,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { addSignRequest, onError } = deps
    const sending = dappRequestChainAdapters.get(message.chainId).sendBatch
    if (!sending) {
        declineRequest(
            message,
            new Error(`${message.chainId} sends no batch for a dApp`),
            onError,
        )
        return
    }

    trackRequest(deps, message, null)
    Promise.resolve()
        .then(() => sending.prepare(request))
        .then(
            prepared => {
                if (
                    deps.pendingRequests.get(requestKey(message))?.isWithdrawn
                ) {
                    forgetRequest(deps, message)
                    return
                }
                const signRequest: UnsignedTransactionSignRequest = {
                    id: generateOrderedUniqueId(),
                    type: 'transactions',
                    // Hands the signed first transaction back unsent: the
                    // chain records the batch before anything is broadcast.
                    transport: 'callback',
                    sourceType: message.sourceType,
                    transportId: message.connectionId,
                    sourceMetadata: message.peer,
                    verifiedOrigin: message.verifiedOrigin,
                    txs: [prepared.first],
                    followingTxs: prepared.following,
                    approve: async ([first], _submission, approval) => {
                        if (!first || !approval) {
                            throw new Error(
                                'The batch was approved without its first transaction signed or its review recorded',
                            )
                        }
                        await sending.start(prepared, first, approval)
                        // The batch is running, so a lost answer must not
                        // read as a failure the user could retry.
                        await answerSubmitted(deps, message, {
                            type: 'send-batch',
                            batchId: prepared.batchId,
                        }).catch((error: unknown) => {
                            logger.warn(
                                '[connections] answering a started batch failed',
                                { connectionId: message.connectionId, error },
                            )
                        })
                    },
                    ...requestLifecycle(message, deps, () => signRequest),
                }
                addSignRequest(signRequest)
                settleTrackedRequest(deps, message, signRequest)
            },
            (error: unknown) => {
                declineUnlessWithdrawn(deps, message, toError(error), onError)
            },
        )
}

const UNKNOWN_BATCH_MESSAGE = 'No batch with this id was sent by this session'

// Nothing is signed, so the user isn't told of a refusal. A chain with its own
// code for an unknown id rejects `locate` with it rather than answering null.
const enqueueShowBatchRequest = (
    message: RequestMessage,
    batchId: string,
    deps: EnqueueInboundRequestDeps,
): void => {
    const sending = dappRequestChainAdapters.get(message.chainId).sendBatch
    if (!sending) {
        declineRequest(
            message,
            new Error(`${message.chainId} sends no batch for a dApp`),
            deps.onError,
        )
        return
    }
    Promise.resolve()
        .then(() => sending.locate(batchId, message.authorizedAccounts))
        .then(
            located => {
                if (!located) {
                    rejectInBackground(
                        message,
                        new ConnectionsError(
                            'invalid-payload',
                            UNKNOWN_BATCH_MESSAGE,
                        ),
                    )
                    return
                }
                deps.showTransaction?.(located)
                return message.respond({ type: 'show-batch' })
            },
            (error: unknown) => {
                rejectInBackground(message, toError(error))
            },
        )
        .catch((error: unknown) => {
            logger.warn('[connections] show-batch answer failed', {
                connectionId: message.connectionId,
                error,
            })
        })
}

/**
 * A sheet held open for the user. `decision` is true only on approve, and
 * resolves false after `dismiss`.
 */
export type DappRequestPrompt = {
    decision: Promise<boolean>
    dismiss: () => void
}

export type ConfirmNetworkSwitch = (request: {
    scope: ChainScope
    peer: ConnectionPeer
}) => DappRequestPrompt

/**
 * `decision` resolves true only once the token is on `accountAddress`, false
 * on cancel, and rejects when the token can't be read or added.
 */
export type ConfirmWatchAsset = (request: {
    scope: ChainScope
    assetId: string
    accountAddress: string
    peer: ConnectionPeer
}) => DappRequestPrompt

/**
 * Opens the prompt, then answers `result` once the user approves. An expiry or
 * close while it is open dismisses it and answers nothing. A rejection from
 * the decision or from `respond` is a failure, not a success.
 */
const answerAfterPrompt = (
    message: RequestMessage,
    deps: EnqueueInboundRequestDeps,
    openPrompt: () => DappRequestPrompt,
    result: WalletOperationResult,
): void => {
    const { onError } = deps
    let prompt: DappRequestPrompt
    try {
        prompt = openPrompt()
    } catch (error) {
        declineRequest(message, toError(error), onError)
        return
    }
    trackRequest(deps, message, null, prompt.dismiss)

    const isOpen = (): boolean => deps.pendingRequests.has(requestKey(message))
    prompt.decision.then(
        isApproved => {
            if (!isOpen()) return
            forgetRequest(deps, message)
            if (!isApproved) {
                rejectInBackground(message, new DappRequestRejectedError())
                return
            }
            message
                .respond(result)
                .catch((error: unknown) =>
                    declineRequest(message, toError(error), onError),
                )
        },
        (error: unknown) => {
            if (!isOpen()) return
            forgetRequest(deps, message)
            const failure = toError(error)
            if (failure instanceof DappRequestExplainedError) {
                rejectInBackground(message, failure)
                return
            }
            declineRequest(message, failure, onError)
        },
    )
}

/**
 * Asks the user, then answers once they approve; the handler's `respond`
 * performs the switch.
 */
const enqueueNetworkSwitch = (
    message: RequestMessage,
    networkId: NetworkId,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { confirmNetworkSwitch, onError } = deps
    if (!confirmNetworkSwitch) {
        declineRequest(
            message,
            new ConnectionsError(
                'unsupported-operation',
                'This wallet cannot confirm a network switch here',
            ),
            onError,
        )
        return
    }
    answerAfterPrompt(
        message,
        deps,
        () =>
            confirmNetworkSwitch({
                scope: { chainId: message.chainId, networkId },
                peer: message.peer,
            }),
        { type: 'switch-network' },
    )
}

// The request names no account, so the token goes to the one the connection
// reports first, which is the account the dApp acts as.
const enqueueWatchAsset = (
    message: RequestMessage,
    assetId: string,
    deps: EnqueueInboundRequestDeps,
): void => {
    const { confirmWatchAsset, onError, accounts } = deps
    if (!confirmWatchAsset) {
        declineRequest(
            message,
            new ConnectionsError(
                'unsupported-operation',
                'This wallet cannot add a token here',
            ),
            onError,
        )
        return
    }
    const [authorized] = message.authorizedAccounts
    const account =
        authorized === undefined
            ? undefined
            : findAccountByAddressOn(accounts, message.chainId, authorized)
    const accountAddress = account
        ? chainAccountOf(account, message.chainId)?.address
        : undefined
    if (!accountAddress) {
        declineRequest(
            message,
            new ConnectionsError(
                'unauthorized-account',
                'The account is not in this wallet',
            ),
            onError,
        )
        return
    }
    answerAfterPrompt(
        message,
        deps,
        () =>
            confirmWatchAsset({
                scope: getSelectedScope(message.chainId),
                assetId,
                accountAddress,
                peer: message.peer,
            }),
        { type: 'watch-asset' },
    )
}

/** Opens the wallet's own view of a transaction the peer asked about. */
export type ShowTransaction = (target: {
    scope: ChainScope
    txId: string
}) => void

export type EnqueueInboundRequestDeps = {
    transactionSigning: ChainTransactionSigning
    addSignRequest: (request: SignRequest) => void
    removeSignRequest: (request: SignRequest) => void
    /** Read live: requests arrive in bursts between renders. */
    isSignRequestPending: (id: string) => boolean
    isSignRequestPastApproval: (id: string) => boolean
    accounts: WalletAccount[]
    /**
     * Every request still open for the user, so a `request-expired` message
     * can withdraw the right one. It must outlive a remount,
     * as the sign requests it mirrors do.
     */
    pendingRequests: PendingRequestLedger
    /**
     * Without one a refused or undeliverable request closes the sheet with no
     * explanation. The registry's emitter on mobile; the approval window
     * passes its own surface.
     */
    onError?: ConnectionErrorReporter
    /** Without one a network switch is declined. */
    confirmNetworkSwitch?: ConfirmNetworkSwitch
    /** Without one a watch-asset request is declined. */
    confirmWatchAsset?: ConfirmWatchAsset
    /** Without one a batch the peer asks to show is answered but nothing opens. */
    showTransaction?: ShowTransaction
    /**
     * Set by a surface that must not broadcast (the extension's approval
     * window): the signed send goes here, and the receiver broadcasts it and
     * answers the peer. Resolves with the receiver's outcome; a rejection
     * means no outcome came back, so this surface still answers the peer, and
     * a receiver that did take the send ignores that late answer.
     */
    submitSignedSend?: (
        signed: SignedTransaction[],
    ) => Promise<SignedSendOutcome>
}

export type SignedSendOutcome =
    | { status: 'submitted'; txId: string }
    | { status: 'failed'; error: Error }

/**
 * Pure over its deps so the browser's approval window, which has no hook realm,
 * can call it directly. The handler declares the message's `sourceType`, so a
 * new transport reaches the pipeline without this adapter knowing it exists.
 */
export const enqueueInboundRequest = (
    message: InboundMessage,
    deps: EnqueueInboundRequestDeps,
): void => {
    if (message.kind === 'request-expired') {
        withdrawExpiredRequest(message, deps)
        return
    }
    if (message.kind === 'request-withdrawn') {
        declineWithdrawnRequest(message, deps)
        return
    }
    if (message.kind === 'connection-closed') {
        withdrawClosedConnection(message.connectionId, deps)
        return
    }
    if (message.kind !== 'request') return

    const openConnections = openRequestConnections(deps)
    // A fresh WalletKit client (any teardown and re-init) re-emits every
    // request it still holds. Answering the copy would answer the original.
    const known = deps.pendingRequests.get(requestKey(message))
    if (known?.submitted) {
        answerSubmitted(deps, message, known.submitted).catch(
            (error: unknown) => {
                logger.warn('[connections] answering a sent request failed', {
                    connectionId: message.connectionId,
                    error,
                })
            },
        )
        return
    }
    if (known) {
        logger.debug('[connections] ignored a re-delivered request', {
            connectionId: message.connectionId,
            correlationId: message.correlationId,
        })
        return
    }

    const breach = pendingCapacityBreach(openConnections, message.connectionId)
    if (breach) {
        // Not toasted: a peer flooding requests would flood the user too.
        logger.warn('[connections] refused a request over the pending cap', {
            connectionId: message.connectionId,
            breach,
        })
        rejectInBackground(message, new PendingRequestCapacityError())
        return
    }

    if (message.operation.type === 'sign-transactions') {
        // `useChainTransactionSigning` resolves one chain's hook per mount, so
        // a message naming any other chain finds no enqueue and is declined.
        const enqueue = deps.transactionSigning.get(message.chainId)
        if (!enqueue) {
            declineRequest(
                message,
                new Error(
                    `No signing adapter mounted for chain ${message.chainId}`,
                ),
                deps.onError,
            )
            return
        }

        // Tracked before the enqueue, which resolves and then awaits the fee
        // calculator: an expiry can land in between, and the resolve step
        // itself can throw synchronously (an escaped throw would kill the
        // registry's listener loop, so answer the peer here instead).
        trackRequest(deps, message, null)
        let enqueued: ReturnType<EnqueueTransactionSigning>
        try {
            enqueued = enqueue(
                {
                    group: message.operation.group,
                    authorizedAccounts: message.authorizedAccounts,
                },
                {
                    sourceType: message.sourceType,
                    transportId: message.connectionId,
                    // Serializable id so a multisig sync-flow handoff can
                    // answer this exact request after an app kill.
                    payloadId: handoffPayloadId(message.correlationId),
                    sourceMetadata: message.peer,
                    verifiedOrigin: message.verifiedOrigin,
                    // A failed delivery must propagate: it is how a
                    // dead-socket revival surfaces as retryable rather than
                    // as a fake success.
                    respondWithResult: async signed => {
                        await message.respond({
                            type: 'sign-transactions',
                            signed,
                        })
                        forgetRequest(deps, message)
                    },
                    respondWithReject: () => {
                        forgetRequest(deps, message)
                        rejectInBackground(
                            message,
                            new DappRequestRejectedError(),
                        )
                    },
                    respondWithSoftReject: async error => {
                        await message.reject(error)
                        forgetRequest(deps, message)
                    },
                    respondWithError: error => {
                        const isAnswered = failRequest(
                            message,
                            error,
                            deps.onError,
                        )
                        if (isAnswered) forgetRequest(deps, message)
                        return isAnswered
                    },
                },
            )
        } catch (error) {
            forgetRequest(deps, message)
            declineRequest(message, toError(error), deps.onError)
            return
        }
        // `enqueue` can still reject past its own handling (re-encoding a
        // fee-adjusted group); un-caught that is an unanswered peer.
        enqueued.then(
            request => settleTrackedRequest(deps, message, request ?? null),
            (error: unknown) => {
                declineUnlessWithdrawn(
                    deps,
                    message,
                    toError(error),
                    deps.onError,
                )
            },
        )
        return
    }

    if (message.operation.type === 'send-transaction') {
        enqueueSendTransactionRequest(message, message.operation.request, deps)
        return
    }

    if (message.operation.type === 'switch-network') {
        enqueueNetworkSwitch(message, message.operation.networkId, deps)
        return
    }

    if (message.operation.type === 'watch-asset') {
        enqueueWatchAsset(message, message.operation.assetId, deps)
        return
    }

    if (message.operation.type === 'send-batch') {
        enqueueSendBatchRequest(message, message.operation.request, deps)
        return
    }

    if (message.operation.type === 'show-batch') {
        enqueueShowBatchRequest(message, message.operation.batchId, deps)
        return
    }

    // The operation union is closed; the only remaining case is 'sign-data'.
    if (message.operation.type !== 'sign-data') {
        enqueueMessageRequest(
            message,
            message.operation.type,
            message.operation.request,
            deps,
        )
        return
    }

    enqueueSignDataRequest(message, message.operation.payload, deps)
}

/**
 * Resolves the chain's own `useEnqueueTransactionSigning` hook and memoises
 * the result with the chain id it answers for. Mirrors the onramp
 * `useEnsureRampDestination` pattern: the adapter's hook runs as part of this
 * one, so a caller switching `chainId` between renders changes the hook
 * order underneath it and must remount rather than re-render.
 */
export const useChainTransactionSigning = (
    chainId: ChainId,
): ChainTransactionSigning => {
    const useEnqueue =
        dappRequestChainAdapters.get(chainId).useEnqueueTransactionSigning
    const enqueue = useEnqueue()
    return useMemo<ChainTransactionSigning>(
        () => new Map([[chainId, enqueue]]),
        [chainId, enqueue],
    )
}

export type UseConnectionSigningAdapterOptions = {
    confirmNetworkSwitch?: ConfirmNetworkSwitch
    confirmWatchAsset?: ConfirmWatchAsset
    showTransaction?: ShowTransaction
}

// Android can recreate the tree inside a live runtime: the sign requests stay
// queued, and the fresh client re-delivers each one it still holds.
const ledgers = new WeakMap<ConnectionRegistry, PendingRequestLedger>()

const ledgerFor = (registry: ConnectionRegistry): PendingRequestLedger => {
    const ledger = ledgers.get(registry) ?? new Map()
    ledgers.set(registry, ledger)
    return ledger
}

/** Every handler normalises into `InboundMessage`, so a new connection kind needs no change here. */
export const useConnectionSigningAdapter = (
    registry: ConnectionRegistry,
    chainId: ChainId,
    options?: UseConnectionSigningAdapterOptions,
): void => {
    const confirmNetworkSwitch = options?.confirmNetworkSwitch
    const confirmWatchAsset = options?.confirmWatchAsset
    const showTransaction = options?.showTransaction
    const transactionSigning = useChainTransactionSigning(chainId)
    const { addSignRequest, removeSignRequest } = useSigningRequest()
    const accounts = useAllAccounts()

    // The registry's own channel, so a WalletConnect failure raises the same
    // toast the handler's errors do.
    const onError: ConnectionErrorReporter = (error, scope) =>
        registry.reportError(error, scope)

    const pendingRequests = ledgerFor(registry)
    const depsRef = useRef<EnqueueInboundRequestDeps>({
        transactionSigning,
        addSignRequest,
        removeSignRequest,
        isSignRequestPending,
        isSignRequestPastApproval,
        accounts,
        pendingRequests,
        onError,
        confirmNetworkSwitch,
        confirmWatchAsset,
        showTransaction,
    })
    depsRef.current = {
        transactionSigning,
        addSignRequest,
        removeSignRequest,
        isSignRequestPending,
        isSignRequestPastApproval,
        accounts,
        pendingRequests,
        onError,
        confirmNetworkSwitch,
        confirmWatchAsset,
        showTransaction,
    }

    useEffect(
        () =>
            registry.subscribeToMessages(message =>
                enqueueInboundRequest(message, depsRef.current),
            ),
        [registry],
    )
}
