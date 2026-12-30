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
    isChainId,
    type ChainId,
    type ChainScope,
    type I18nKey,
    type NetworkId,
    type SignedTransaction,
} from '@perawallet/wallet-core-chain-contract'
import type {
    ConnectionErrorScope,
    ConnectionProposal,
    MessageOperationType,
    SourceType,
    WalletOperation,
    WalletOperationResult,
} from '@perawallet/wallet-core-connections'
import {
    DAPP_REQUEST_FAILURES,
    type DappRequestFailure,
} from '@perawallet/wallet-core-connections/dappRequest'
import {
    AppError,
    decodeFromBase64,
    encodeToBase64,
    ErrorCategory,
    parseTypedJson,
    stringifyTypedJson,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type {
    Connection,
    ConnectionKind,
    ConnectionOrigin,
    ConnectionPeer,
} from '@perawallet/wallet-extension-connections'

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const isStringArray = (value: unknown): value is string[] =>
    Array.isArray(value) && value.every(item => typeof item === 'string')

const isOptionalString = (value: unknown): value is Optional<string> =>
    value === undefined || typeof value === 'string'

// chrome.runtime.sendMessage is JSON; the only non-JSON fields on an
// operation / result are byte arrays, carried as base64 on the wire.

type SignDataPayload = Extract<
    WalletOperation,
    { type: 'sign-data' }
>['payload']
type LegacySignDataPayload = Extract<SignDataPayload, readonly unknown[]>
type Arc60SignDataPayload = Exclude<SignDataPayload, readonly unknown[]>

type WireArc60SignDataPayload = Omit<Arc60SignDataPayload, 'authData'> & {
    authData: Omit<Arc60SignDataPayload['authData'], 'authenticatorData'> & {
        /** base64 of `authenticatorData`. */
        authenticatorData: string
    }
}

export type WireWalletOperation =
    | Extract<WalletOperation, { type: 'sign-transactions' }>
    | Extract<WalletOperation, { type: MessageOperationType }>
    | Extract<WalletOperation, { type: 'switch-network' }>
    | Extract<WalletOperation, { type: 'watch-asset' }>
    | {
          type: 'send-transaction'
          /** `stringifyTypedJson` of the request, whose bigints JSON drops. */
          request: string
      }
    | {
          type: 'sign-data'
          payload: WireArc60SignDataPayload | LegacySignDataPayload
      }

export type WireWalletOperationResult =
    | Extract<WalletOperationResult, { type: 'sign-transactions' }>
    | Extract<WalletOperationResult, { type: 'switch-network' }>
    | Extract<WalletOperationResult, { type: 'watch-asset' }>
    | Extract<WalletOperationResult, { type: 'send-transaction' }>
    | {
          type: MessageOperationType
          /** base64 of the signature. */
          signature: string
      }
    | {
          type: 'sign-data'
          /** base64 of each signature. */
          signatures: string[]
      }

// The browser registers no chain that sends a batch for a dApp, and nothing
// carries a batch's bigints across a message hop.
const UNSERVED_TYPES = ['send-batch', 'show-batch'] as const

type UnservedType = (typeof UNSERVED_TYPES)[number]

const isUnserved = <T extends { type: string }>(
    value: T,
): value is Extract<T, { type: UnservedType }> =>
    (UNSERVED_TYPES as readonly string[]).includes(value.type)

const refuseUnserved = (type: UnservedType): never => {
    throw new Error(`${type} cannot cross a browser message hop`)
}

export const encodeWalletOperation = (
    operation: WalletOperation,
): WireWalletOperation => {
    if (isUnserved(operation)) return refuseUnserved(operation.type)
    if (operation.type === 'send-transaction') {
        return {
            type: 'send-transaction',
            request: stringifyTypedJson(operation.request),
        }
    }
    if (operation.type !== 'sign-data') return operation
    if (Array.isArray(operation.payload)) {
        return { type: 'sign-data', payload: operation.payload }
    }
    const payload = operation.payload as Arc60SignDataPayload
    return {
        type: 'sign-data',
        payload: {
            ...payload,
            authData: {
                ...payload.authData,
                authenticatorData: encodeToBase64(
                    payload.authData.authenticatorData,
                ),
            },
        },
    }
}

export const decodeWalletOperation = (
    operation: WireWalletOperation,
): WalletOperation => {
    if (operation.type === 'send-transaction') {
        return {
            type: 'send-transaction',
            request: parseTypedJson(operation.request),
        }
    }
    if (operation.type !== 'sign-data') return operation
    if (Array.isArray(operation.payload)) {
        return { type: 'sign-data', payload: operation.payload }
    }
    const payload = operation.payload as WireArc60SignDataPayload
    return {
        type: 'sign-data',
        payload: {
            ...payload,
            authData: {
                ...payload.authData,
                authenticatorData: decodeFromBase64(
                    payload.authData.authenticatorData,
                ),
            },
        },
    }
}

export const encodeWalletOperationResult = (
    result: WalletOperationResult,
): WireWalletOperationResult => {
    if (isUnserved(result)) return refuseUnserved(result.type)
    if (result.type === 'send-transaction') return result
    if (result.type === 'sign-transactions') return result
    if (result.type === 'switch-network') return result
    if (result.type === 'watch-asset') return result
    if (result.type !== 'sign-data') {
        return {
            type: result.type,
            signature: encodeToBase64(result.signature),
        }
    }
    return {
        type: 'sign-data',
        signatures: result.signatures.map(encodeToBase64),
    }
}

export const decodeWalletOperationResult = (
    result: WireWalletOperationResult,
): WalletOperationResult => {
    if (result.type === 'sign-transactions') return result
    if (result.type === 'switch-network') return result
    if (result.type === 'watch-asset') return result
    if (result.type === 'send-transaction') return result
    if (result.type !== 'sign-data') {
        return {
            type: result.type,
            signature: decodeFromBase64(result.signature),
        }
    }
    return {
        type: 'sign-data',
        signatures: result.signatures.map(decodeFromBase64),
    }
}

export const isWireWalletOperation = (
    value: unknown,
): value is WireWalletOperation => {
    if (!isRecord(value)) return false
    switch (value.type) {
        case 'sign-transactions': {
            return Array.isArray(value.group)
        }
        case 'sign-data': {
            return Array.isArray(value.payload) || isRecord(value.payload)
        }
        case 'switch-network': {
            return typeof value.networkId === 'string'
        }
        case 'watch-asset': {
            return typeof value.assetId === 'string'
        }
        case 'send-transaction': {
            return typeof value.request === 'string'
        }
        case 'sign-message':
        case 'sign-typed-data': {
            return (
                isRecord(value.request) &&
                typeof value.request.method === 'string' &&
                typeof value.request.signer === 'string'
            )
        }
        default: {
            return false
        }
    }
}

export const isWireWalletOperationResult = (
    value: unknown,
): value is WireWalletOperationResult => {
    if (!isRecord(value)) return false
    switch (value.type) {
        case 'sign-transactions': {
            return (
                Array.isArray(value.signed) &&
                value.signed.every(
                    item => item === null || typeof item === 'string',
                )
            )
        }
        case 'switch-network':
        case 'watch-asset': {
            return true
        }
        case 'send-transaction': {
            return typeof value.txId === 'string'
        }
        case 'sign-message':
        case 'sign-typed-data': {
            return typeof value.signature === 'string'
        }
        case 'sign-data': {
            return isStringArray(value.signatures)
        }
        default: {
            return false
        }
    }
}

/** UI / service worker → offscreen registry host, request/response. */
export const CONNECTIONS_CONTROL_SCOPE = 'pera-connections-control' as const

/** A signed transaction on its way to be broadcast; `bytes` is base64. */
export type WireSignedTransaction = {
    scope: ChainScope
    id: string
    bytes: string
    isPartiallySigned?: true
}

export const encodeSignedTransactions = (
    signed: readonly SignedTransaction[],
): WireSignedTransaction[] =>
    signed.map(({ scope, id, bytes, isPartiallySigned }) => ({
        scope,
        id,
        bytes: encodeToBase64(bytes),
        // The receiving host refuses to broadcast on this mark.
        ...(isPartiallySigned && { isPartiallySigned }),
    }))

export const decodeSignedTransactions = (
    wire: readonly WireSignedTransaction[],
): SignedTransaction[] =>
    wire.map(({ scope, id, bytes, isPartiallySigned }) => ({
        scope,
        id,
        bytes: decodeFromBase64(bytes),
        ...(isPartiallySigned && { isPartiallySigned }),
    }))

const isWireScope = (value: unknown): value is ChainScope =>
    isRecord(value) &&
    isChainId(value.chainId) &&
    typeof value.networkId === 'string'

export const isWireSignedTransactions = (
    value: unknown,
): value is WireSignedTransaction[] =>
    Array.isArray(value) &&
    value.length > 0 &&
    value.every(
        (item: unknown) =>
            isRecord(item) &&
            isWireScope(item.scope) &&
            typeof item.id === 'string' &&
            typeof item.bytes === 'string' &&
            (item.isPartiallySigned === undefined ||
                item.isPartiallySigned === true),
    )

/** A broadcast that failed; `messageKey` is `AppError.metadata.messageKey`, as on the `error` event. */
export type WireSubmitFailure = {
    name: string
    message: string
    messageKey?: I18nKey
}

// Only an `AppError` reaches `resolveErrorCopy`'s translated branch, so an
// error that crossed the wire with a key is rebuilt as one.
export const rebuildWireError = ({
    name,
    message,
    messageKey,
}: WireSubmitFailure): Error => {
    const error = messageKey
        ? new AppError(message, {
              category: ErrorCategory.CONNECTIONS,
              messageKey,
          })
        : new Error(message)
    error.name = name
    return error
}

export type WireSignedSendOutcome =
    | { ok: true; txId: string }
    | ({ ok: false } & WireSubmitFailure)

export const isWireSignedSendOutcome = (
    value: unknown,
): value is WireSignedSendOutcome => {
    if (!isRecord(value)) return false
    if (value.ok === true) return typeof value.txId === 'string'
    return (
        value.ok === false &&
        typeof value.name === 'string' &&
        typeof value.message === 'string' &&
        isOptionalString(value.messageKey)
    )
}

export type ConnectionsControlMessage = {
    scope: typeof CONNECTIONS_CONTROL_SCOPE
} & (
    | {
          kind: 'pair'
          uri: string
          origin?: ConnectionOrigin
          /**
           * Browser-verified origin of the requesting tab, stamped by the service
           * worker from `sender.origin`; absent for paste/QR pairings. NOT the
           * dApp-asserted peer URL.
           */
          requesterOrigin?: string
      }
    | { kind: 'abandon-pairing'; pairingId: string }
    | { kind: 'disconnect'; connectionId: string }
    | { kind: 'disconnect-all' }
    /**
     * The user approved the request in the window and it is being signed; a
     * withdrawal then leaves it for the window's answer.
     */
    | {
          kind: 'mark-request-approved'
          connectionId: string
          correlationId: string
      }
    | {
          kind: 'change-account'
          connectionId: string
          chainId: string
          address: string
      }
    | { kind: 'reconnect-all' }
    | {
          kind: 'approve-proposal'
          proposalId: string
          accounts: string[]
          /** The site warning level the approval window showed the user. */
          shownSiteWarning?: string
      }
    | { kind: 'reject-proposal'; proposalId: string; reason?: string }
    /** Broadcast a send the approval surface signed, and answer its request. */
    | {
          kind: 'submit-send'
          connectionId: string
          correlationId: string
          signedTransactions: WireSignedTransaction[]
      }
    | {
          kind: 'respond'
          connectionId: string
          correlationId: string
          outcome:
              | { ok: true; result: WireWalletOperationResult }
              | {
                    ok: false
                    /** Reaches the dApp; never wallet-private. */
                    message: string
                    isUserRejection?: boolean
                    /** Mapped to the dApp's wire code; absent answers a generic internal error. A decline is `isUserRejection`, never this. */
                    failure?: Exclude<DappRequestFailure, 'user-rejected'>
                }
      }
)

export type ConnectionsControlKind = ConnectionsControlMessage['kind']

export type ConnectionsControlResultByKind = {
    pair: { pairingId: string }
    'abandon-pairing': void
    disconnect: void
    'disconnect-all': void
    'change-account': void
    'mark-request-approved': void
    'reconnect-all': void
    'approve-proposal': { connection: Connection }
    'reject-proposal': void
    respond: void
    'submit-send': { txIds: string[] } | { failure: WireSubmitFailure }
}

export type ConnectionsControlResult<K extends ConnectionsControlKind> =
    ConnectionsControlResultByKind[K]

export type ConnectionsControlResponse =
    | { ok: true; result?: unknown }
    | { ok: false; error: string }

export const isConnectionsControlResponse = (
    value: unknown,
): value is ConnectionsControlResponse => {
    if (!isRecord(value)) return false
    if (value.ok === true) return true
    return value.ok === false && typeof value.error === 'string'
}

const isRespondOutcome = (
    value: unknown,
): value is Extract<
    ConnectionsControlMessage,
    { kind: 'respond' }
>['outcome'] => {
    if (!isRecord(value)) return false
    if (value.ok === true) return isWireWalletOperationResult(value.result)
    return (
        value.ok === false &&
        typeof value.message === 'string' &&
        (value.isUserRejection === undefined ||
            typeof value.isUserRejection === 'boolean') &&
        (value.failure === undefined ||
            (value.failure !== 'user-rejected' &&
                DAPP_REQUEST_FAILURES.some(known => known === value.failure)))
    )
}

export const isConnectionsControlMessage = (
    value: unknown,
): value is ConnectionsControlMessage => {
    if (!isRecord(value)) return false
    if (value.scope !== CONNECTIONS_CONTROL_SCOPE) return false
    switch (value.kind) {
        case 'pair': {
            return (
                typeof value.uri === 'string' &&
                (value.origin === undefined || isRecord(value.origin)) &&
                isOptionalString(value.requesterOrigin)
            )
        }
        case 'abandon-pairing': {
            return typeof value.pairingId === 'string'
        }
        case 'disconnect': {
            return typeof value.connectionId === 'string'
        }
        case 'mark-request-approved': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.correlationId === 'string'
            )
        }
        case 'change-account': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.chainId === 'string' &&
                typeof value.address === 'string'
            )
        }
        case 'disconnect-all':
        case 'reconnect-all': {
            return true
        }
        case 'approve-proposal': {
            return (
                typeof value.proposalId === 'string' &&
                isStringArray(value.accounts) &&
                isOptionalString(value.shownSiteWarning)
            )
        }
        case 'reject-proposal': {
            return (
                typeof value.proposalId === 'string' &&
                isOptionalString(value.reason)
            )
        }
        case 'respond': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.correlationId === 'string' &&
                isRespondOutcome(value.outcome)
            )
        }
        case 'submit-send': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.correlationId === 'string' &&
                isWireSignedTransactions(value.signedTransactions)
            )
        }
        default: {
            return false
        }
    }
}

/** Offscreen → service worker, acked: what needs an approval surface. */
export const CONNECTIONS_REQUEST_SCOPE = 'pera-connections-request' as const

export type ConnectionApprovalRequest =
    | {
          kind: 'connection-proposal'
          proposalId: string
          pairingId?: string
          connectionKind: ConnectionKind
          peer: ConnectionPeer
          /** Chain-reported network ids (`ChainScope['networkId']`), not a four-value Algorand type. */
          requested: {
              networks: string[]
              chains: ChainId[]
              methods: string[]
          }
          expiresAt: number
          /** See `ConnectionsControlMessage`'s `pair.requesterOrigin`. */
          requesterOrigin?: string
      }
    | {
          kind: 'connection-request'
          connectionId: string
          correlationId: string
          /** The chain this request answers for; the approval window rebuilds `InboundMessage` from it. */
          chainId: ChainId
          operation: WireWalletOperation
          authorizedAccounts: string[]
          peer: ConnectionPeer
          /** The handler's own label; the approval window has no other way to know it. */
          sourceType: SourceType
          /** See `InboundMessage.verifiedOrigin`; the approval window must not derive it from `peer`. */
          verifiedOrigin?: string
      }
    /**
     * The handler answered the peer itself (its request expired), so any
     * approval surface still open for it must settle with no decision. Without
     * this the user can approve a request the dApp was already told timed out,
     * and the signature is produced and then discarded.
     */
    | {
          kind: 'connection-request-withdrawn'
          connectionId: string
          correlationId: string
      }
    // Notification-only: the host already refused the peer, and the surface
    // exists so the user learns why their click did nothing.
    | {
          kind: 'connection-error'
          reason: ConnectionErrorReason
          pairingId?: string
          peer?: ConnectionPeer
          /** Only the network-mismatch notice names a network. */
          activeNetwork?: NetworkId
      }

/**
 * `delivery-failed` is the post-decision case: the approval window has already
 * closed on the bridge ack, so this notice is the only place left to tell the
 * user the dApp never heard their answer.
 */
export const CONNECTION_ERROR_REASONS = [
    'network-mismatch',
    'delivery-failed',
] as const

export type ConnectionErrorReason = (typeof CONNECTION_ERROR_REASONS)[number]

const isConnectionErrorReason = (
    value: unknown,
): value is ConnectionErrorReason =>
    CONNECTION_ERROR_REASONS.includes(value as ConnectionErrorReason)

export type ConnectionApprovalRequestMessage = {
    scope: typeof CONNECTIONS_REQUEST_SCOPE
    request: ConnectionApprovalRequest
}

const isPeer = (value: unknown): value is ConnectionPeer =>
    isRecord(value) && typeof value.name === 'string'

export const isConnectionApprovalRequest = (
    value: unknown,
): value is ConnectionApprovalRequest => {
    if (!isRecord(value)) return false
    switch (value.kind) {
        case 'connection-proposal': {
            return (
                typeof value.proposalId === 'string' &&
                isOptionalString(value.pairingId) &&
                typeof value.connectionKind === 'string' &&
                isPeer(value.peer) &&
                isRecord(value.requested) &&
                isStringArray(value.requested.networks) &&
                Array.isArray(value.requested.chains) &&
                value.requested.chains.every(isChainId) &&
                isStringArray(value.requested.methods) &&
                typeof value.expiresAt === 'number' &&
                isOptionalString(value.requesterOrigin)
            )
        }
        case 'connection-request': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.correlationId === 'string' &&
                isChainId(value.chainId) &&
                isWireWalletOperation(value.operation) &&
                isStringArray(value.authorizedAccounts) &&
                isPeer(value.peer) &&
                typeof value.sourceType === 'string' &&
                isOptionalString(value.verifiedOrigin)
            )
        }
        case 'connection-request-withdrawn': {
            return (
                typeof value.connectionId === 'string' &&
                typeof value.correlationId === 'string'
            )
        }
        case 'connection-error': {
            if (!isConnectionErrorReason(value.reason)) return false
            if (!isOptionalString(value.pairingId)) return false
            if (value.peer !== undefined && !isPeer(value.peer)) return false
            // Kept required where the copy interpolates it.
            return (
                value.reason !== 'network-mismatch' ||
                typeof value.activeNetwork === 'string'
            )
        }
        default: {
            return false
        }
    }
}

export const isConnectionApprovalRequestMessage = (
    value: unknown,
): value is ConnectionApprovalRequestMessage =>
    isRecord(value) &&
    value.scope === CONNECTIONS_REQUEST_SCOPE &&
    isConnectionApprovalRequest(value.request)

/**
 * Every listener on the request scope must answer, or Chrome closes the port and
 * the sender's await settles wrongly. For a proposal/request the ack means
 * ACCEPTANCE (the decision returns on the control scope); for an error, DISMISSAL.
 */
export type ConnectionsAck = { ok: true }

export const isConnectionsAck = (value: unknown): value is ConnectionsAck =>
    isRecord(value) && value.ok === true

/** Offscreen → every UI realm, fire-and-forget. */
export const CONNECTIONS_EVENT_SCOPE = 'pera-connections-event' as const

/** A `ConnectionProposal` without its `approve` / `reject` closures. */
export type ConnectionProposalSummary = Omit<
    ConnectionProposal,
    'approve' | 'reject'
>

export type ConnectionsEvent =
    | { kind: 'proposal'; proposal: ConnectionProposalSummary }
    | {
          kind: 'error'
          message: string
          name: string
          /** `AppError.metadata.messageKey`, so the UI can still translate it. */
          messageKey?: I18nKey
          scope?: ConnectionErrorScope
      }

export type ConnectionsEventMessage = {
    scope: typeof CONNECTIONS_EVENT_SCOPE
    event: ConnectionsEvent
}

const isProposalSummary = (
    value: unknown,
): value is ConnectionProposalSummary =>
    isRecord(value) &&
    typeof value.kind === 'string' &&
    typeof value.proposalId === 'string' &&
    isOptionalString(value.pairingId) &&
    isPeer(value.peer) &&
    isRecord(value.requested) &&
    isStringArray(value.requested.networks) &&
    Array.isArray(value.requested.chains) &&
    value.requested.chains.every(isChainId) &&
    isStringArray(value.requested.methods) &&
    typeof value.expiresAt === 'number'

export const isConnectionsEvent = (
    value: unknown,
): value is ConnectionsEvent => {
    if (!isRecord(value)) return false
    switch (value.kind) {
        case 'proposal': {
            return isProposalSummary(value.proposal)
        }
        case 'error': {
            return (
                typeof value.message === 'string' &&
                typeof value.name === 'string' &&
                isOptionalString(value.messageKey) &&
                (value.scope === undefined || isRecord(value.scope))
            )
        }
        default: {
            return false
        }
    }
}

export const isConnectionsEventMessage = (
    value: unknown,
): value is ConnectionsEventMessage =>
    isRecord(value) &&
    value.scope === CONNECTIONS_EVENT_SCOPE &&
    isConnectionsEvent(value.event)
