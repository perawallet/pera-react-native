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

import type {
    ChainId,
    ChainScope,
    NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import {
    DappRequestFailedError,
    dappRequestChainAdapters,
    isDappUserRejection,
    walletNoticeChainId,
    type ConnectionHandler,
    type ConnectionProposal,
    type DappRequestChainAdapter,
    type WalletNotice,
    type WalletOperationResult,
    type WalletOperationType,
} from '@perawallet/wallet-core-connections'
import { createHandlerKit } from '@perawallet/wallet-core-connections/handlerKit'
import {
    encodeToBase64,
    generateOrderedUniqueId,
    logger,
    type Optional,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type {
    Connection,
    ConnectionId,
    ConnectionPeer,
} from '@perawallet/wallet-extension-connections'
import {
    JsonRpcErrorCode,
    jsonRpcError,
    jsonRpcResult,
    sanitizeErrorForWebview,
    sanitizeRejectReason,
    type JsonRpcRequest,
    type JsonRpcResponse,
} from './codec'
import { sanitizeDappIcons } from './icons'
import {
    acceptedSiteWarning,
    acknowledgedSiteWarningOf,
    canSiteSeeAccounts,
    isWorseSiteWarning,
    readSiteWarning,
    type DappAccount,
    type DappConnection,
    type DappRequestContext,
    type DappRespond,
    type DappTransport,
    type SiteWarningLevel,
} from './models'
import {
    DAPP_KIND,
    DAPP_METHODS,
    DAPP_NOTIFICATIONS,
    DAPP_PROPOSAL_TTL_MS,
    DAPP_REQUEST_TTL_MS,
    type DappMethod,
} from './protocol'

export type DappHandlerDeps = {
    transport: DappTransport
    /**
     * The chain this realm answers for. The `window.pera` protocol carries no
     * chain, so it is fixed per handler.
     */
    chainId: ChainId
    getNetworkId: (chainId: ChainId) => NetworkId
    getCustomNetworkGenesisHash: () => Optional<string>
    /**
     * The wallet's current signing-capable accounts. Read on every answer, not
     * cached: a connection's approved list is filtered down to what this still
     * returns, so an account the user has since deleted or demoted disappears
     * from the page's view without the connection itself being touched.
     */
    getAccounts: () => DappAccount[]
    /**
     * The site-safety warning for the page's origin. A site whose warning is
     * worse than the one accepted at approval sees no accounts and goes back
     * through an approval, where the warning shows. Absent, every site is clear.
     */
    siteWarningOf?: (origin: string) => Promise<SiteWarningLevel>
    /**
     * Read again after every site check, and when the wallet pushes accounts to
     * a page; a request carries the reading it arrived with on its context. A
     * realm that never answers a page passes `() => true`.
     */
    isWalletLocked: () => boolean | Promise<boolean>
    now?: () => number
    proposalTtlMs?: number
    requestTtlMs?: number
}

const MAX_PEER_NAME_LENGTH = 100
const MAX_PEER_DESCRIPTION_LENGTH = 300

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

const isDappConnection = (
    connection: Connection,
): connection is DappConnection => connection.kind === DAPP_KIND

const isDappMethod = (method: string): method is DappMethod =>
    (DAPP_METHODS as readonly string[]).includes(method)

// What the user grants at connect. Empty signatures are public data the wallet
// answers unprompted, so they are served but never listed as a permission.
const PERMISSION_METHODS: readonly DappMethod[] = DAPP_METHODS.filter(
    method => method !== 'getEmptySignatures',
)

const toWireResult = (result: WalletOperationResult): unknown => {
    switch (result.type) {
        case 'sign-transactions': {
            return result.signed
        }
        case 'sign-data': {
            return result.signatures.map(encodeToBase64)
        }
        default: {
            throw new Error(`The dApp bridge routes no ${result.type} request`)
        }
    }
}

const toErrorResponse = (
    id: JsonRpcRequest['id'],
    error: Error,
    relayableErrorNames: readonly string[],
): JsonRpcResponse => {
    if (isDappUserRejection(error)) {
        return jsonRpcError(
            id,
            JsonRpcErrorCode.UserRejected,
            'The user rejected the request',
        )
    }
    // The registry's own payload validation names the offending field; that
    // only echoes the page's request back at it.
    if ((error as { code?: unknown }).code === 'invalid-payload') {
        return jsonRpcError(id, JsonRpcErrorCode.InvalidParams, error.message)
    }
    return jsonRpcError(
        id,
        JsonRpcErrorCode.InternalError,
        sanitizeErrorForWebview(error, relayableErrorNames),
    )
}

const chainNotSupported = (id: JsonRpcRequest['id']): JsonRpcResponse =>
    jsonRpcError(
        id,
        JsonRpcErrorCode.NetworkNotSupported,
        'The wallet cannot answer requests for this chain',
    )

export const createDappConnectionHandler = (
    deps: DappHandlerDeps,
): ConnectionHandler<DappConnection> => {
    const now = deps.now ?? (() => Date.now())
    const proposalTtlMs = deps.proposalTtlMs ?? DAPP_PROPOSAL_TTL_MS
    const requestTtlMs = deps.requestTtlMs ?? DAPP_REQUEST_TTL_MS

    const kit = createHandlerKit(DAPP_KIND, {
        logTag: '[dapp]',
        notInitializedError: () => new Error('dapp handler is not initialized'),
    })
    const { requireContext, store } = kit
    let unsubscribe: Nullable<() => void> = null
    const openProposals = new Set<string>()
    const pendingTimers = new Set<ReturnType<typeof setTimeout>>()

    const getConnection = async (
        origin: string,
    ): Promise<Optional<DappConnection>> => {
        const connection = await store().get(origin)
        return connection && isDappConnection(connection)
            ? connection
            : undefined
    }

    // Pruned against the live account list on every read, never just at
    // approval: an account deleted or demoted since must not be handed back to
    // the page as one it may still ask us to sign for.
    const accountsFor = (connection: DappConnection): DappAccount[] => {
        const known = new Map(
            deps.getAccounts().map(account => [account.address, account]),
        )
        return connection.accounts.flatMap(address => {
            const account = known.get(address)
            return account ? [account] : []
        })
    }

    // The site check can wait on the network: a disconnect or a lock that landed
    // during it has already told the page, so both are read again after it.
    const visibleConnection = async (
        connection: DappConnection,
        isWalletLocked: boolean,
    ): Promise<Optional<DappConnection>> => {
        const canSee = await canSiteSeeAccounts(
            isWalletLocked,
            connection,
            // `window.pera` connections are keyed by the site's origin.
            connection.id,
            deps.siteWarningOf,
        )
        if (!canSee) return undefined
        const current = await getConnection(connection.id)
        return (await deps.isWalletLocked()) ? undefined : current
    }

    // What a connected site is answered: its connection while it may see
    // accounts, `locked` while the wallet hides them, else nothing.
    const answerableConnection = async (
        ctx: DappRequestContext,
    ): Promise<Optional<DappConnection | 'locked'>> => {
        const connection = await getConnection(ctx.origin)
        if (!connection) return undefined
        const visible = await visibleConnection(connection, ctx.isWalletLocked)
        if (visible) return visible
        return ctx.isWalletLocked || (await deps.isWalletLocked())
            ? 'locked'
            : undefined
    }

    const emptySignaturesOf = (
        adapter: DappRequestChainAdapter,
        accounts: DappAccount[],
    ): Record<string, string> =>
        adapter.emptySignaturesFor?.(accounts.map(({ address }) => address)) ??
        {}

    // Empty signatures are public, so they ride along with the accounts rather
    // than costing the page a second request (use-wallet's connect-flow form).
    const connectResult = (
        adapter: DappRequestChainAdapter,
        connection: DappConnection,
        network: string,
    ) => {
        const accounts = accountsFor(connection)
        return {
            accounts,
            network,
            emptySignatures: emptySignaturesOf(adapter, accounts),
        }
    }

    // Looked up per request, not at construction: a realm may build the
    // handler before its bootstrap has registered the chain's adapters.
    const chainAdapter = (): Optional<DappRequestChainAdapter> =>
        dappRequestChainAdapters.has(deps.chainId)
            ? dappRequestChainAdapters.get(deps.chainId)
            : undefined

    const activeScope = (): ChainScope => ({
        chainId: deps.chainId,
        networkId: deps.getNetworkId(deps.chainId),
    })

    const deliver = (
        respond: DappRespond,
        response: JsonRpcResponse,
    ): Promise<void> =>
        respond(response).catch((error: unknown) => {
            logger.warn('[dapp] response never reached the page', { error })
        })

    const buildPeer = (
        ctx: DappRequestContext,
        params: Record<string, unknown>,
    ): ConnectionPeer => {
        const name =
            typeof params.name === 'string' && params.name.trim()
                ? params.name.trim().slice(0, MAX_PEER_NAME_LENGTH)
                : new URL(ctx.origin).host
        const description =
            typeof params.description === 'string' && params.description.trim()
                ? params.description
                      .trim()
                      .slice(0, MAX_PEER_DESCRIPTION_LENGTH)
                : undefined
        const icons =
            sanitizeDappIcons(params.icons, ctx.origin) ??
            (ctx.faviconUrl ? [ctx.faviconUrl] : undefined)
        return {
            name,
            url: ctx.origin,
            ...(description ? { description } : {}),
            ...(icons ? { icons } : {}),
        }
    }

    const handleConnect = async (
        ctx: DappRequestContext,
        request: JsonRpcRequest,
        respond: DappRespond,
    ): Promise<void> => {
        // Claimed before the first `await`, not after: two connect() calls in
        // one task would both suspend on the store read, both find the slot
        // free, and both open a proposal for the one origin.
        if (openProposals.has(ctx.origin)) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.InvalidRequest,
                    'A connect request is already pending for this origin',
                ),
            )
        }
        openProposals.add(ctx.origin)
        const release = (response: JsonRpcResponse): Promise<void> => {
            openProposals.delete(ctx.origin)
            return deliver(respond, response)
        }
        const adapter = chainAdapter()
        if (!adapter) return release(chainNotSupported(request.id))

        const params = isRecord(request.params) ? request.params : {}
        const siteWarning = await readSiteWarning(
            deps.siteWarningOf,
            ctx.origin,
        )
        // Read last: the site check can wait on the network, and the user may
        // disconnect the site meanwhile.
        const existing = await getConnection(ctx.origin)
        const isFlaggedReconnect =
            existing !== undefined &&
            isWorseSiteWarning(siteWarning, acknowledgedSiteWarningOf(existing))
        // A locked wallet answers no account, so it goes through the approval,
        // which unlocks first.
        const isLocked = ctx.isWalletLocked || (await deps.isWalletLocked())
        const reconnecting =
            isFlaggedReconnect || isLocked ? undefined : existing
        // Before any network answer: the wrong-network errors name the wallet's
        // active network, so running them first let an unapproved page read it
        // off a gesture-free connect(). A reconnect still needs no gesture.
        if (!reconnecting && !ctx.hasUserActivation) {
            return release(
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.Unauthorized,
                    'connect() must be called from a user gesture',
                ),
            )
        }
        const network = adapter.resolveReportedNetwork(
            activeScope(),
            deps.getCustomNetworkGenesisHash(),
        )
        if (!network) {
            return release(
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.NetworkNotSupported,
                    'The wallet is on a network this connection cannot use',
                ),
            )
        }
        if (typeof params.network === 'string' && params.network !== network) {
            return release(
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.NetworkNotSupported,
                    `The wallet is on ${network}, not ${params.network}`,
                ),
            )
        }
        if (reconnecting) {
            kit.recordActivity(reconnecting.id)
            return release(
                jsonRpcResult(
                    request.id,
                    connectResult(adapter, reconnecting, network),
                ),
            )
        }

        const proposalId = generateOrderedUniqueId()
        const peer = buildPeer(ctx, params)
        const expiresAt = now() + proposalTtlMs
        let settled = false
        const timer = setTimeout(() => {
            if (settled) return
            settle()
            releaseSlot()
            void deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.RequestTimedOut,
                    'The connection request expired',
                ),
            )
        }, proposalTtlMs)
        pendingTimers.add(timer)
        const settle = (): void => {
            settled = true
            clearTimeout(timer)
            pendingTimers.delete(timer)
        }
        const releaseSlot = (): void => {
            openProposals.delete(ctx.origin)
        }

        const proposal: ConnectionProposal = {
            kind: DAPP_KIND,
            proposalId,
            peer,
            requesterOrigin: ctx.origin,
            requested: {
                networks: [network],
                chains: [deps.chainId],
                methods: [...PERMISSION_METHODS],
            },
            expiresAt,
            approve: async (accounts, options) => {
                if (settled)
                    throw new Error(
                        'The connection proposal has already been settled',
                    )
                settle()
                const accepted = acceptedSiteWarning(
                    siteWarning,
                    options?.shownSiteWarning,
                )
                // The user never saw this warning; the next request shows it.
                if (isWorseSiteWarning(siteWarning, accepted)) {
                    releaseSlot()
                    await deliver(
                        respond,
                        jsonRpcError(
                            request.id,
                            JsonRpcErrorCode.UserRejected,
                            sanitizeRejectReason(undefined),
                        ),
                    )
                    throw new DappRequestFailedError(
                        'The site has a warning the user was not shown',
                    )
                }
                const connection: DappConnection = {
                    id: ctx.origin,
                    kind: DAPP_KIND,
                    name: peer.name,
                    peer,
                    accounts,
                    status: 'active',
                    createdAt: now(),
                    lastActiveAt: now(),
                    metadata: { acknowledgedSiteWarning: accepted },
                }
                try {
                    await store().upsert(connection)
                } finally {
                    // Freed only once the record exists (or the attempt has
                    // failed): a second tab claiming the slot mid-upsert would
                    // open a second proposal for the one origin.
                    releaseSlot()
                }
                await deliver(
                    respond,
                    jsonRpcResult(
                        request.id,
                        connectResult(adapter, connection, network),
                    ),
                )
                return connection
            },
            reject: async reason => {
                if (settled) return
                settle()
                releaseSlot()
                await deliver(
                    respond,
                    jsonRpcError(
                        request.id,
                        JsonRpcErrorCode.UserRejected,
                        sanitizeRejectReason(reason),
                    ),
                )
                // Turning a flagged site away ends the grant it already held.
                if (isFlaggedReconnect) await disconnect(ctx.origin)
            },
        }
        requireContext().onProposal(proposal)
    }

    const handleSign = async (
        ctx: DappRequestContext,
        request: JsonRpcRequest,
        respond: DappRespond,
        type: WalletOperationType,
    ): Promise<void> => {
        const adapter = chainAdapter()
        if (!adapter) return deliver(respond, chainNotSupported(request.id))
        const connection = await getConnection(ctx.origin)
        if (!connection) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.Unauthorized,
                    'Not connected: call connect() first',
                ),
            )
        }
        const params = isRecord(request.params) ? request.params : {}
        const parsed = adapter.parseSigningParams(type, params)
        if (!parsed.ok) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.InvalidParams,
                    parsed.message,
                ),
            )
        }

        const correlationId = generateOrderedUniqueId()
        let settled = false
        const timer = setTimeout(() => {
            if (settled) return
            settle()
            requireContext().onRequestExpired(connection.id, correlationId)
            void deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.RequestTimedOut,
                    'The wallet did not answer in time',
                ),
            )
        }, requestTtlMs)
        pendingTimers.add(timer)
        const settle = (): void => {
            settled = true
            clearTimeout(timer)
            pendingTimers.delete(timer)
        }

        requireContext().onMessage({
            kind: 'request',
            chainId: deps.chainId,
            connectionId: connection.id,
            correlationId,
            sourceType: 'injected',
            authorizedAccounts: connection.accounts,
            peer: connection.peer,
            verifiedOrigin: ctx.origin,
            rawOperation: { type, params: parsed.payload },
            // Delivery failure must propagate so the request stays answerable
            // (the page may be reachable again on retry); settle only on success.
            respond: async result => {
                await respond(jsonRpcResult(request.id, toWireResult(result)))
                settle()
            },
            reject: async error => {
                await respond(
                    toErrorResponse(
                        request.id,
                        error,
                        adapter.relayableErrorNames,
                    ),
                )
                settle()
            },
        })
        await store().upsert({
            ...connection,
            lastActiveAt: now(),
        })
    }

    // `connect()` already carries these; this lets a page refresh them after
    // a rekey, and gives SDKs the same request they send over WalletConnect.
    const handleGetEmptySignatures = async (
        ctx: DappRequestContext,
        request: JsonRpcRequest,
        respond: DappRespond,
    ): Promise<void> => {
        const adapter = chainAdapter()
        if (!adapter) return deliver(respond, chainNotSupported(request.id))
        const connection = await answerableConnection(ctx)
        if (connection === 'locked') {
            return deliver(respond, jsonRpcResult(request.id, {}))
        }
        if (!connection) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.Unauthorized,
                    'Not connected: call connect() first',
                ),
            )
        }
        const params = isRecord(request.params) ? request.params : {}
        const network = adapter.resolveReportedNetwork(
            activeScope(),
            deps.getCustomNetworkGenesisHash(),
        )
        if (!network) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.NetworkNotSupported,
                    'The wallet is on a network this connection cannot use',
                ),
            )
        }
        // Rekey state is only held for the active network, so another
        // network's answer would be a guess.
        if (typeof params.network === 'string' && params.network !== network) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.NetworkNotSupported,
                    `The wallet is on ${network}, not ${params.network}`,
                ),
            )
        }
        return deliver(
            respond,
            jsonRpcResult(
                request.id,
                emptySignaturesOf(adapter, accountsFor(connection)),
            ),
        )
    }

    const disconnect = async (id: ConnectionId): Promise<void> => {
        const connection = await getConnection(id)
        if (!connection) return
        await store().remove(id)
        await deps.transport
            .notify(id, {
                jsonrpc: '2.0',
                method: DAPP_NOTIFICATIONS.disconnect,
                params: {},
            })
            .catch(() => {})
        requireContext().onDisconnected(id)
    }

    const dispatch = async (
        ctx: DappRequestContext,
        request: JsonRpcRequest,
        respond: DappRespond,
    ): Promise<void> => {
        if (!isDappMethod(request.method)) {
            return deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.MethodNotFound,
                    `Unknown method '${request.method}'`,
                ),
            )
        }
        switch (request.method) {
            case 'connect': {
                return handleConnect(ctx, request, respond)
            }
            case 'requestTransactionSigning': {
                return handleSign(ctx, request, respond, 'sign-transactions')
            }
            case 'requestDataSigning': {
                return handleSign(ctx, request, respond, 'sign-data')
            }
            case 'getAddresses': {
                const connection = await answerableConnection(ctx)
                if (connection && connection !== 'locked') {
                    return deliver(
                        respond,
                        jsonRpcResult(request.id, accountsFor(connection)),
                    )
                }
                // Locked: no accounts, and signing still goes through the
                // approval. Flagged since its approval: Unauthorized, so the
                // site reconnects and the warning is shown before approval.
                return deliver(
                    respond,
                    connection === 'locked'
                        ? jsonRpcResult(request.id, [])
                        : jsonRpcError(
                              request.id,
                              JsonRpcErrorCode.Unauthorized,
                              'Not connected: call connect() first',
                          ),
                )
            }
            case 'getEmptySignatures': {
                return handleGetEmptySignatures(ctx, request, respond)
            }
            case 'disconnect': {
                await disconnect(ctx.origin)
                return deliver(respond, jsonRpcResult(request.id, null))
            }
        }
    }

    const onRequest = (
        ctx: DappRequestContext,
        request: JsonRpcRequest,
        respond: DappRespond,
    ): void => {
        void dispatch(ctx, request, respond).catch((error: unknown) => {
            // A connect that threw between claiming the origin's slot and
            // handing over the proposal would otherwise hold it forever; a
            // connect that got as far as a live proposal cannot be here.
            if (request.method === 'connect') openProposals.delete(ctx.origin)
            logger.error('[dapp] request failed', {
                method: request.method,
                error,
            })
            void deliver(
                respond,
                jsonRpcError(
                    request.id,
                    JsonRpcErrorCode.InternalError,
                    'Internal error',
                ),
            )
        })
    }

    // Never widens what the page was approved for: only the connection's own
    // addresses still in the wallet are reported.
    const notificationFor = async (
        id: ConnectionId,
        notice: WalletNotice,
    ): Promise<
        Nullable<{ method: string; params: Record<string, unknown> }>
    > => {
        if (notice.type === 'network-changed') {
            const network = chainAdapter()?.resolveReportedNetwork(
                notice.scope,
                deps.getCustomNetworkGenesisHash(),
            )
            return network
                ? {
                      method: DAPP_NOTIFICATIONS.networkChanged,
                      params: { network },
                  }
                : null
        }
        if (notice.type === 'lock-changed') {
            const connection = await getConnection(id)
            if (!connection) return null
            const visible = await visibleConnection(connection, notice.isLocked)
            return {
                method: DAPP_NOTIFICATIONS.accountsChanged,
                params: {
                    accounts: visible
                        ? accountsFor(visible).map(({ address }) => address)
                        : [],
                },
            }
        }
        const connection = await getConnection(id)
        if (!connection?.accounts.some(a => notice.changed.includes(a))) {
            return null
        }
        const visible = await visibleConnection(
            connection,
            await deps.isWalletLocked(),
        )
        if (!visible) return null
        return {
            method: DAPP_NOTIFICATIONS.accountsChanged,
            params: {
                accounts: visible.accounts.filter(a =>
                    notice.accounts.includes(a),
                ),
            },
        }
    }

    const restore = async (): Promise<DappConnection[]> =>
        (await store().list()).filter(isDappConnection)

    return {
        kind: DAPP_KIND,
        async initialize(ctx) {
            kit.attach(ctx)
            unsubscribe = deps.transport.onRequest(onRequest)
        },
        async teardown() {
            unsubscribe?.()
            unsubscribe = null
            pendingTimers.forEach(timer => clearTimeout(timer))
            pendingTimers.clear()
            openProposals.clear()
            kit.detach()
        },
        disconnect,
        async disconnectAll() {
            const all = await restore()
            await Promise.all(all.map(connection => disconnect(connection.id)))
        },
        restore,
        matchesChainScope: (_, scope) =>
            scope.chainId === deps.chainId &&
            scope.networkId === deps.getNetworkId(deps.chainId),
        methodsFor: () => [...PERMISSION_METHODS],
        async notify(id, notice: WalletNotice) {
            // The protocol carries one chain, fixed per handler.
            if (
                notice.type !== 'lock-changed' &&
                !new Set([deps.chainId]).has(walletNoticeChainId(notice))
            ) {
                return
            }
            const notification = await notificationFor(id, notice)
            if (!notification) return
            await deps.transport.notify(id, { jsonrpc: '2.0', ...notification })
        },
    }
}
