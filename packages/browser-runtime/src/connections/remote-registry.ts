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
    chainScopesServedBy,
    ConnectionsError,
    type ConnectionErrorScope,
    type ConnectionHandler,
    type ConnectionProposal,
    type ConnectionRegistryClient,
} from '@perawallet/wallet-core-connections'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import type { ConnectionKind } from '@perawallet/wallet-extension-connections'

import { onConnectionsEvent, sendConnectionsControlMessage } from './client'
import { rebuildWireError, type ConnectionsEvent } from './protocol'

type ProposalListener = (proposal: ConnectionProposal) => void
type ErrorListener = (error: Error, scope?: ConnectionErrorScope) => void

/**
 * URI claims, `describeUri`, `scopesFor` and `methodsFor` are answered locally from
 * un-initialized handler instances; every lifecycle call goes to the offscreen
 * document, which owns the live handlers. No host surface by type: inbound
 * requests route offscreen → service worker → approval window, never to a UI realm.
 */
export const createRemoteConnectionRegistry = (options: {
    handlers: ConnectionHandler[]
}): ConnectionRegistryClient => {
    const handlers = new Map<ConnectionKind, ConnectionHandler>(
        options.handlers.map(handler => [handler.kind, handler]),
    )
    const proposalListeners = new Set<ProposalListener>()
    const errorListeners = new Set<ErrorListener>()
    let unsubscribeEvents: Nullable<() => void> = null

    const claimingHandler = (uri: string): Nullable<ConnectionHandler> =>
        [...handlers.values()].find(h => h.canHandleUri?.(uri)) ?? null

    const toProposal = (
        summary: Extract<ConnectionsEvent, { kind: 'proposal' }>['proposal'],
    ): ConnectionProposal => ({
        ...summary,
        approve: async (accounts, options) => {
            const { connection } = await sendConnectionsControlMessage({
                kind: 'approve-proposal',
                proposalId: summary.proposalId,
                accounts,
                shownSiteWarning: options?.shownSiteWarning,
            })
            return connection
        },
        reject: async reason => {
            await sendConnectionsControlMessage({
                kind: 'reject-proposal',
                proposalId: summary.proposalId,
                reason,
            })
        },
    })

    // A throwing subscriber must not abort the fan-out to the others.
    const handleEvent = (event: ConnectionsEvent): void => {
        if (event.kind === 'proposal') {
            const proposal = toProposal(event.proposal)
            for (const listener of proposalListeners) {
                try {
                    listener(proposal)
                } catch (listenerError) {
                    logger.warn('[connections] proposal listener threw', {
                        error: listenerError,
                    })
                }
            }
            return
        }
        const error = rebuildWireError(event)
        for (const listener of errorListeners) {
            try {
                listener(error, event.scope)
            } catch (listenerError) {
                logger.warn('[connections] error listener threw', {
                    error: listenerError,
                })
            }
        }
    }

    // One chrome listener for both channels, held only while someone is
    // subscribed.
    const syncEventSubscription = (): void => {
        const wanted = proposalListeners.size + errorListeners.size > 0
        if (wanted && !unsubscribeEvents) {
            unsubscribeEvents = onConnectionsEvent(handleEvent)
        } else if (!wanted && unsubscribeEvents) {
            unsubscribeEvents()
            unsubscribeEvents = null
        }
    }

    const subscribe = <T>(set: Set<T>, listener: T): (() => void) => {
        set.add(listener)
        syncEventSubscription()
        return () => {
            set.delete(listener)
            syncEventSubscription()
        }
    }

    return {
        // The offscreen document owns the boot, and `pair` reaches it only once it is up.
        whenReady: () => Promise.resolve(),
        pair: async (uri, opts) => {
            const handler = claimingHandler(uri)
            if (!handler?.pair) {
                throw new ConnectionsError(
                    'no-handler',
                    'No connection handler accepts this URI',
                )
            }
            const { pairingId } = await sendConnectionsControlMessage({
                kind: 'pair',
                uri,
                origin: opts?.origin,
            })
            return pairingId
        },
        abandonPairing: pairingId => {
            void sendConnectionsControlMessage({
                kind: 'abandon-pairing',
                pairingId,
            }).catch((error: unknown) => {
                logger.warn('[connections] abandon-pairing failed', {
                    pairingId,
                    error,
                })
            })
        },
        describeUri: uri => claimingHandler(uri)?.describeUri?.(uri) ?? {},
        scopesFor: connection => {
            const handler = handlers.get(connection.kind)
            return handler ? chainScopesServedBy(handler, connection) : []
        },
        methodsFor: connection =>
            handlers.get(connection.kind)?.methodsFor(connection) ?? [],
        disconnect: async id => {
            await sendConnectionsControlMessage({
                kind: 'disconnect',
                connectionId: id,
            })
        },
        disconnectAll: async () => {
            await sendConnectionsControlMessage({ kind: 'disconnect-all' })
        },
        changeAccount: async (id, chainId, address) => {
            await sendConnectionsControlMessage({
                kind: 'change-account',
                connectionId: id,
                chainId,
                address,
            })
        },
        subscribeToProposals: listener =>
            subscribe(proposalListeners, listener),
        subscribeToErrors: listener => subscribe(errorListeners, listener),
    }
}
