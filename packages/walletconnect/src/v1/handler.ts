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
    logger,
    withTimeout,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import type { ConnectionId } from '@perawallet/wallet-extension-connections'
import { createHandlerKit } from '@perawallet/wallet-core-connections/handlerKit'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    createConnectorRegistry,
    createWalletConnectConnector,
} from '../connection'
import { isV1ChainIdAcceptable } from '../shared/chainSupport'
import { IDLE_END_TIMEOUT_MS, isIdleSession } from '../shared/idleSession'
import { redactWalletConnectUri, walletConnectLogContext } from '../shared/uri'
import { WalletConnectError } from '../shared/errors'
import { createV1ConnectorBinding } from './binding'
import {
    bridgeUrlFromV1Uri,
    grantedMethodsOf,
    isSecureBridgeUrl,
    isV1PairingUri,
    isWalletConnectV1Connection,
    WALLET_CONNECT_V1_KIND,
    type WalletConnectV1Handler,
    type WalletConnectV1Connection,
} from './connection'
import {
    createStorageAnsweredRequests,
    type WalletConnectV1AnsweredRequests,
} from './answeredRequests'
import { createV1ProposalHandlers } from './proposals'
import { createV1RequestHandlers } from './requests'
import { createV1SessionRestorer } from './restore'
import {
    createKeystoreSessionKeyStore,
    type WalletConnectV1SessionKeyStore,
} from './secrets'
import { startReconnectSweep } from '../shared/reconnectSweep'
import { createWalletConnectV1Delivery } from './deliver'

export type CreateWalletConnectV1HandlerOptions = {
    /**
     * Injected rather than read from a store: a store default would drag the
     * blockchain package into every importer's module graph, `apps/browser` included.
     */
    chainId: ChainId
    getNetworkId: (chainId: ChainId) => NetworkId
    /** Defaults to the keystore; the extension's offscreen document has none. */
    sessionKeys?: WalletConnectV1SessionKeyStore
    /** Defaults to the provider's key-value storage. */
    answeredRequests?: WalletConnectV1AnsweredRequests
    restoreWhen?: () => Promise<void>
    shouldRevokeForAccountRemoval?: (
        connection: WalletConnectV1Connection,
    ) => boolean
}

// v1 is one bridge WebSocket per session, so this handler owns N connectors rather than one relay.
export const createWalletConnectV1Handler = (
    options: CreateWalletConnectV1HandlerOptions,
): WalletConnectV1Handler => {
    const {
        chainId,
        getNetworkId,
        restoreWhen,
        shouldRevokeForAccountRemoval,
    } = options
    const getScope = (): ChainScope => ({
        chainId,
        networkId: getNetworkId(chainId),
    })
    const sessionKeys = options.sessionKeys ?? createKeystoreSessionKeyStore()
    const answeredRequests =
        options.answeredRequests ??
        createStorageAnsweredRequests(() => getProvider().keyValueStorage)

    // Pending origins are keyed by clientId: on v1 the connector IS the pairing.
    const kit = createHandlerKit(WALLET_CONNECT_V1_KIND, {
        logTag: '[WC v1]',
        notInitializedError: () =>
            new WalletConnectError(
                'The WalletConnect v1 handler was used before initialize()',
            ),
        activityLogFields: id => ({ clientId: id }),
    })
    const { store } = kit
    let stopSweep: Nullable<() => void> = null
    // Instance state, not module state: a UI realm constructs this handler
    // for its descriptors alone and must never see another realm's sockets.
    // Declared before `bindHandlers` exists, so the binder is deferred.
    const connectors = createConnectorRegistry({
        bindHandlers: connector => bindHandlers(connector),
    })
    const delivery = createWalletConnectV1Delivery(
        connectors,
        answeredRequests,
        chainId,
    )

    const requests = createV1RequestHandlers({
        kit,
        connectors,
        getScope,
        answeredRequests,
        shouldRevokeForAccountRemoval,
    })
    const proposals = createV1ProposalHandlers({
        kit,
        connectors,
        getScope,
        sessionKeys,
        connectionFor: requests.connectionFor,
    })
    const { bindHandlers, forgetSession } = createV1ConnectorBinding({
        kit,
        connectors,
        sessionKeys,
        answeredRequests,
        handleSessionRequest: proposals.handleSessionRequest,
        handleSignTxn: requests.handleSignTxn,
        handleSignData: requests.handleSignData,
        handleGetEmptySignatures: requests.handleGetEmptySignatures,
    })
    const { restore: restoreSessions } = createV1SessionRestorer({
        kit,
        connectors,
        sessionKeys,
        answeredRequests,
        bindHandlers,
    })

    const disconnect = async (id: ConnectionId): Promise<void> => {
        const connector = connectors.get(id)
        if (connector?.connected) {
            try {
                await connector.killSession({ message: 'User disconnected' })
            } catch (error) {
                // Local cleanup must happen even when the peer is unreachable.
                logger.warn('[WC v1] killSession failed', {
                    connectionId: id,
                    error,
                })
            }
        }
        await forgetSession(id)
        await store().remove(id)
    }

    // v1 sessions never expire and each holds a bridge socket, so an abandoned
    // one, or one granted an account since removed, is ended here. Revived first, because only a live connector can tell
    // the dApp; that opens its socket, so a request the bridge queued can replay
    // and briefly prompt for a session about to end. The client's `killSession`
    // only encrypts and queues the frame today; the bound keeps a client that
    // waits for an ack from hanging the boot, at the cost of a lingering key.
    const restore = async () => {
        await restoreWhen?.()
        const sessions = await restoreSessions()
        const now = Date.now()
        // An ungranted session has no re-consent path in v1, so it is ended
        // and the dApp offers its connect button again.
        const ending = sessions.filter(
            session =>
                isIdleSession(session, now) ||
                grantedMethodsOf(session).length === 0 ||
                shouldRevokeForAccountRemoval?.(session),
        )
        await withTimeout(
            Promise.allSettled(
                ending.map(({ id }) => {
                    logger.warn(
                        '[WC v1] ending an idle, ungranted or revoked session',
                        {
                            connectionId: id,
                        },
                    )
                    return disconnect(id)
                }),
            ),
            IDLE_END_TIMEOUT_MS,
            'ending idle, ungranted or revoked WalletConnect v1 sessions',
        ).catch((error: unknown) => {
            logger.warn(
                '[WC v1] idle, ungranted or revoked sessions are still ending',
                {
                    error,
                },
            )
        })
        return sessions.filter(session => !ending.includes(session))
    }

    return {
        kind: WALLET_CONNECT_V1_KIND,

        canHandleUri: isV1PairingUri,

        describeUri: uri => walletConnectLogContext(uri),

        initialize: async next => {
            kit.attach(next)
            // The sweep reads the connector registry when a trigger fires, so
            // it is safe before `restore()`; replaced, never stacked.
            stopSweep?.()
            stopSweep = startReconnectSweep(() => connectors.reconnectAll())
        },

        // Closes the sockets but ends no session: a socket with no context to
        // answer from would throw on every frame. `restore()` reopens them from
        // the stored keys; `disconnectAll` is the explicit kill.
        teardown: async () => {
            stopSweep?.()
            stopSweep = null
            proposals.clear()
            connectors.closeAll()
            kit.detach()
        },

        pair: async (uri, opts) => {
            if (!isV1PairingUri(uri)) {
                logger.warn('[WC v1] refused a URI this handler cannot pair', {
                    ...walletConnectLogContext(uri),
                    uri: redactWalletConnectUri(uri),
                })
                throw new WalletConnectError(
                    'Not a WalletConnect v1 pairing URI',
                )
            }
            const bridge = bridgeUrlFromV1Uri(uri)
            if (!bridge || !isSecureBridgeUrl(bridge)) {
                logger.warn('[WC v1] refused an insecure bridge', {
                    ...walletConnectLogContext(uri),
                })
                throw new WalletConnectError(
                    'WalletConnect v1 bridge must be https or wss',
                )
            }
            // The shared factory keeps the SDK from adopting its own localStorage session.
            const connector = createWalletConnectConnector({ uri })
            bindHandlers(connector)
            connectors.register(connector.clientId, connector)
            if (opts?.origin)
                kit.pendingOrigins.remember(connector.clientId, opts.origin)
            // One connector per pairing: the clientId is the pairing id and the eventual `Connection.id`.
            return connector.clientId
        },

        abandonPairing: pairingId => {
            proposals.forgetPairing(pairingId)
            connectors.abandonPairing(pairingId)
        },

        reconnect: () => connectors.reconnectAll(),

        ...delivery,

        disconnect,

        disconnectAll: async () => {
            const own = (await store().list()).filter(
                isWalletConnectV1Connection,
            )
            // allSettled: one unreachable peer must not abort the sweep.
            await Promise.allSettled(own.map(({ id }) => disconnect(id)))
        },

        restore,

        // Narrowed first: a malformed own-kind record must not throw here.
        matchesChainScope: (connection, scope) =>
            isWalletConnectV1Connection(connection) &&
            isV1ChainIdAcceptable(connection.metadata.chainId, scope),

        methodsFor: connection =>
            isWalletConnectV1Connection(connection)
                ? [...grantedMethodsOf(connection)]
                : [],
    }
}
