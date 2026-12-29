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
    addressCodecs,
    type ChainId,
    type NetworkId,
} from '@perawallet/wallet-core-chain-contract'
import {
    logger,
    toError,
    withTimeout,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { startReconnectSweep } from '../shared/reconnectSweep'
import type { KeyValueStorageService } from '@perawallet/wallet-extension-platform'
import {
    connectionScope,
    createHandlerKit,
    pairingScope,
} from '@perawallet/wallet-core-connections/handlerKit'
import {
    ConnectionsError,
    walletNoticeChainId,
    type ConnectionHandler,
    type ConnectionProposal,
    type WalletNotice,
    type WalletOperationType,
} from '@perawallet/wallet-core-connections'
import {
    dappRelayableErrorNames,
    dappRequestChainAdapters,
    dappRequestFailureOf,
    dappRequestWireCodeOf,
    type DappRequestFailure,
    type WalletConnectV2ChainSupport,
} from '@perawallet/wallet-core-connections/dappRequest'
import {
    MAX_ERROR_LENGTH,
    sanitizeErrorForWebview,
} from '@perawallet/wallet-core-dapp/wire'
import {
    withAccountsGranted,
    type Connection,
    type ConnectionId,
    type ConnectionOrigin,
    type ConnectionPeer,
} from '@perawallet/wallet-extension-connections'
import {
    WalletConnectError,
    WalletConnectInvalidNetworkError,
    WalletConnectInvalidSessionError,
    WalletConnectPermissionError,
    WalletConnectRequestExpiredError,
    WalletConnectUnsupportedChainsError,
    WalletConnectUnselectedNetworkError,
    WalletConnectUnsupportedMethodError,
    WalletConnectUnsupportedNetworkError,
} from '../shared/errors'
import { IDLE_END_TIMEOUT_MS, isIdleSession } from '../shared/idleSession'
import { toPeer } from '../shared/peer'
import {
    walletConnectSupportFor,
    type WalletConnectSupport,
} from '../shared/chainSupport'
import { parseCaip10AccountIn, toCaip10Account } from './caip'
import {
    createWalletKitClient,
    type ExpirerExpiredEvent,
    type WalletKitClient,
    type WalletKitEvent,
    type WalletKitEventArguments,
    type WalletKitFactory,
    type WalletKitJsonRpcResponse,
    type WalletKitSession,
    type WalletKitSessionProposal,
    type WalletKitSessionRequest,
} from './client'
import {
    describeV2PairingUri,
    isV2PairingUri,
    isWalletConnectV2Connection,
    WALLET_CONNECT_V2_KIND,
    type WalletConnectV2Connection,
} from './connection'
import { loadWalletConnectSdk, type WalletConnectSdk } from './sdk'
import { createWalletConnectV2Storage, REVOKED_TOPICS_KEY } from './storage'
import { toPeerVerification } from './verification'

/**
 * JSON-RPC's server-error code, which is what v1's connector sends for a
 * failed or rejected request — dApps are tuned to it on both protocols.
 */
const JSON_RPC_SERVER_ERROR = -32_000

/** JSON-RPC's internal error, for a public-data answer that failed in the wallet. */
const JSON_RPC_INTERNAL_ERROR = -32_603

/**
 * The two session events the CAIP-25 namespace conventions define, and the
 * only ones dApps ask for. Always declared, because a proposal REQUIRING an
 * event is refused outright by `buildApprovedNamespaces`; emitted only by a
 * chain whose support declares `sessionEvents`, through
 * {@link ConnectionHandler.notify}.
 */
const PERA_V2_EVENTS: readonly string[] = ['accountsChanged', 'chainChanged']

type ProposalNamespaces = Record<
    string,
    { chains?: string[]; methods?: string[]; events?: string[] }
>

/** The chain's own namespace, or a key that is itself one of its chain ids. */
const isChainNamespaceKey = (
    support: WalletConnectSupport,
    key: string,
): boolean =>
    key === support.namespace || key.startsWith(`${support.namespace}:`)

/**
 * The CAIP-2 chains a proposal's namespaces ask for, this chain only. A key
 * may itself be a chain id (`<namespace>:<reference>`), in which case the
 * entry carries no `chains` of its own.
 */
const requestedChains = (
    support: WalletConnectSupport,
    namespaces: ProposalNamespaces,
): string[] =>
    Object.entries(namespaces).flatMap(([key, value]) => {
        if (key === support.namespace) return value.chains ?? []
        return key.startsWith(`${support.namespace}:`) ? [key] : []
    })

const requestedFrom = (
    support: WalletConnectSupport,
    namespaces: ProposalNamespaces,
    field: 'methods' | 'events',
): string[] =>
    Object.entries(namespaces).flatMap(([key, value]) =>
        isChainNamespaceKey(support, key) ? (value[field] ?? []) : [],
    )

const requestedMethods = (
    support: WalletConnectSupport,
    namespaces: ProposalNamespaces,
): string[] => requestedFrom(support, namespaces, 'methods')

/** The rejection a screened-out proposal earns, in the namespace's own terms. */
type ProposalRefusal =
    | 'UNSUPPORTED_NAMESPACE_KEY'
    | 'UNSUPPORTED_CHAINS'
    | 'UNSUPPORTED_METHODS'
    | 'UNSUPPORTED_EVENTS'

/**
 * What `buildApprovedNamespaces` would refuse, decided before the user sees
 * anything: it requires EVERY required chain, method, event and namespace key
 * to be covered, and failing it under Connect throws a raw library error that
 * no retry can fix while the dApp hangs to its own expiry. Only the REQUIRED
 * set matters — optional namespaces are filtered down silently.
 *
 * The chain check is stricter than the library's, and Pera policy: a required
 * id must be its chain's selected network, since only that one is granted.
 */
const screenRequiredNamespaces = (
    chains: readonly WalletConnectV2Chain[],
    namespaces: ProposalNamespaces,
    getNetworkId: (chainId: ChainId) => NetworkId,
): Nullable<ProposalRefusal> => {
    if (
        !Object.keys(namespaces).every(key =>
            chains.some(({ support }) => isChainNamespaceKey(support, key)),
        )
    ) {
        return 'UNSUPPORTED_NAMESPACE_KEY'
    }
    // Any chain of the namespace may serve an id: chains sharing a namespace
    // each know only their own.
    if (
        !chains.every(({ support }) =>
            requestedChains(support, namespaces).every(chainId =>
                isSelectedNetwork(chains, chainId, getNetworkId),
            ),
        )
    ) {
        return 'UNSUPPORTED_CHAINS'
    }
    if (
        !chains.every(({ support, v2 }) =>
            requestedMethods(support, namespaces).every(method =>
                v2.methods.includes(method),
            ),
        )
    ) {
        return 'UNSUPPORTED_METHODS'
    }
    return chains.every(({ support }) =>
        requestedFrom(support, namespaces, 'events').every(event =>
            PERA_V2_EVENTS.includes(event),
        ),
    )
        ? null
        : 'UNSUPPORTED_EVENTS'
}

export type CreateWalletConnectV2HandlerOptions = {
    /**
     * Each chain's selected network. Injected, as in v1: a store default would
     * drag a chain's runtime into every importer's module graph,
     * `apps/browser` included. A session may name several networks per chain,
     * but a request is served only on the selected one.
     */
    getNetworkId: (chainId: ChainId) => NetworkId
    /**
     * Whether a NEW session may include the chain; read on every proposal and
     * settle. Existing sessions and their requests never consult it.
     */
    isDappConnectEnabled: (chainId: ChainId) => boolean
    /**
     * Reown Cloud project id, from `config.reownProjectId`. Empty means v2 is
     * unavailable rather than broken — the relay has no anonymous mode.
     */
    projectId: string
    /** The MMKV store WalletKit persists its sessions and keychain into. */
    keyValueStorage: KeyValueStorageService
    /** Overridden by the spec so a fake WalletKit drives the handler. */
    createWalletKit?: WalletKitFactory
    /**
     * Moves the boot start off `initialize`: the client starts once this
     * resolves, and only for a wallet that already has v2 sessions; any other
     * loads the SDK on its first pairing, which never waits for this. Loading
     * the SDK costs seconds of JS time on a mid-range phone, so the app holds
     * it until the lock screen is gone. Without it, `initialize` starts the
     * client itself.
     */
    startWhen?: () => Promise<void>
    shouldRevokeForAccountRemoval?: (
        connection: Pick<
            Connection,
            'accounts' | 'createdAt' | 'accountsGrantedAt'
        >,
    ) => boolean
    /**
     * Whether a held account can sign for `address` on `chainId`; the handler
     * holds no wallet accounts itself. Without it no session's account can be
     * changed.
     */
    canSignWith?: (chainId: ChainId, address: string) => boolean
}

const dedupe = (values: string[]): string[] => [...new Set(values)]

/**
 * The networks a proposal asks for on one chain, narrowed to the chain's
 * selected one. Network ids are chain-local, so each chain's are resolved
 * through its own adapter and never compared across chains.
 */
const requestedNetworks = (
    { chainId, support }: WalletConnectV2Chain,
    proposal: WalletKitSessionProposal['params'],
    getNetworkId: (chainId: ChainId) => NetworkId,
): NetworkId[] =>
    dedupe([
        ...requestedChains(support, proposal.requiredNamespaces),
        ...requestedChains(support, proposal.optionalNamespaces),
    ]).flatMap(caip2 => {
        const network = support.networkForCaip2ChainId(caip2)
        // Only the selected network is ever served, and the connect sheet
        // badges the chain by what is listed here: granting the rest would
        // hand the dApp networks (a mainnet's testnet) the user never saw.
        return network === getNetworkId(chainId) ? [network] : []
    })

type SupportedNamespace = {
    chains: string[]
    methods: string[]
    events: string[]
    accounts: string[]
}

type WalletConnectV2Chain = {
    chainId: ChainId
    support: WalletConnectSupport
    v2: WalletConnectV2ChainSupport
}

const v2Chains = (): WalletConnectV2Chain[] =>
    dappRequestChainAdapters
        .list()
        .flatMap(({ chainId, walletConnect: support }) =>
            support.v2 ? [{ chainId, support, v2: support.v2 }] : [],
        )

const v2ChainFor = (chainId: ChainId): Nullable<WalletConnectV2Chain> => {
    if (!dappRequestChainAdapters.has(chainId)) return null
    const { walletConnect: support } = dappRequestChainAdapters.get(chainId)
    return support.v2 ? { chainId, support, v2: support.v2 } : null
}

const chainServing = (
    chains: readonly WalletConnectV2Chain[],
    caip2: string,
): Nullable<WalletConnectV2Chain> =>
    chains.find(
        ({ support }) => support.networkForCaip2ChainId(caip2) !== null,
    ) ?? null

const v2ChainForCaip2 = (caip2: string): Nullable<WalletConnectV2Chain> =>
    chainServing(v2Chains(), caip2)

/** The ids a proposal names that Pera serves on some network, selected or not. */
const servedIdsNamed = (
    chains: readonly WalletConnectV2Chain[],
    ...namespaces: ProposalNamespaces[]
): { named: string[]; served: string[] } => {
    const named = dedupe(
        chains.flatMap(({ support }) =>
            namespaces.flatMap(each => requestedChains(support, each)),
        ),
    )
    return {
        named,
        served: named.filter(caip2 => chainServing(chains, caip2) !== null),
    }
}

const refusalErrorOf = (
    refusal: ProposalRefusal,
    required: { named: string[]; served: string[] },
    isSelected: (caip2: string) => boolean,
): WalletConnectError => {
    if (refusal !== 'UNSUPPORTED_CHAINS') {
        return new WalletConnectPermissionError(
            'This dApp requires a WalletConnect capability Pera does not support.',
        )
    }
    // A switch helps only if every required id is served and none is on the
    // current mode: one that is would just become the unselected one.
    return required.served.length === required.named.length &&
        !required.named.some(isSelected)
        ? new WalletConnectUnselectedNetworkError()
        : new WalletConnectUnsupportedChainsError()
}

const isSelectedNetwork = (
    chains: readonly WalletConnectV2Chain[],
    caip2: string,
    getNetworkId: (chainId: ChainId) => NetworkId,
): boolean => {
    const chain = chainServing(chains, caip2)
    return (
        chain !== null &&
        chain.support.networkForCaip2ChainId(caip2) ===
            getNetworkId(chain.chainId)
    )
}

// No codec means no addresses: an address nobody can validate must not be
// offered to, or signed for, a chain.
const addressesOnChain = (
    chainId: ChainId,
    addresses: readonly string[],
): string[] => {
    if (!addressCodecs.has(chainId)) return []
    const codec = addressCodecs.get(chainId)
    return dedupe(
        addresses
            .filter(address => codec.isValid(address))
            .map(address => codec.normalize(address)),
    )
}

/**
 * One namespace per CAIP-2 namespace that the proposal asks for and that has
 * an approved address it can sign with, so a chain the dApp never named, or
 * one the approved account lacks, adds nothing to the session. Chains sharing
 * a namespace merge into one entry: a session holds a single namespace per
 * key, and the last chain's entry would otherwise replace the others'.
 */
const supportedNamespacesFor = (
    chains: readonly WalletConnectV2Chain[],
    proposal: WalletKitSessionProposal['params'],
    addresses: readonly string[],
    getNetworkId: (chainId: ChainId) => NetworkId,
    canSignWith?: (chainId: ChainId, address: string) => boolean,
): Record<string, SupportedNamespace> => {
    const namespaces = new Map<string, SupportedNamespace>()
    for (const chain of chains) {
        const { chainId, support, v2 } = chain
        const caip2Ids = requestedNetworks(
            chain,
            proposal,
            getNetworkId,
        ).flatMap(network => {
            const caip2 = support.caip2ChainIdFor(network)
            return caip2 === null ? [] : [caip2]
        })
        const own = addressesOnChain(chainId, addresses).filter(
            address => !canSignWith || canSignWith(chainId, address),
        )
        if (caip2Ids.length === 0 || own.length === 0) continue
        const existing = namespaces.get(support.namespace)
        namespaces.set(support.namespace, {
            chains: dedupe([...(existing?.chains ?? []), ...caip2Ids]),
            methods: dedupe([...(existing?.methods ?? []), ...v2.methods]),
            events: [...PERA_V2_EVENTS],
            accounts: dedupe([
                ...(existing?.accounts ?? []),
                ...caip2Ids.flatMap(caip2 =>
                    own.map(address => toCaip10Account(caip2, address)),
                ),
            ]),
        })
    }
    return Object.fromEntries(namespaces)
}

const pairTopic = async (
    walletKit: WalletKitClient,
    uri: string,
): Promise<string> => {
    try {
        const { topic } = await walletKit.core.pairing.pair({ uri })
        return topic
    } catch (error) {
        // @walletconnect/core's pair() quotes the whole URI, symKey included,
        // when it fails to parse it, and this error reaches logs.
        if (/symKey=/i.test(toError(error).message)) {
            throw new WalletConnectError(
                'Not a parseable WalletConnect v2 pairing URI',
            )
        }
        throw error
    }
}

/**
 * WalletConnect v2 as one implementation of {@link ConnectionHandler}. Unlike
 * v1's socket per session, v2 is a single relay connection multiplexing every
 * session, so this handler owns one WalletKit client for all of them.
 */
export const createWalletConnectV2Handler = (
    options: CreateWalletConnectV2HandlerOptions,
): ConnectionHandler<WalletConnectV2Connection> => {
    const {
        getNetworkId,
        isDappConnectEnabled,
        projectId,
        keyValueStorage,
        createWalletKit = createWalletKitClient,
        startWhen,
        shouldRevokeForAccountRemoval,
        canSignWith,
    } = options

    const kit = createHandlerKit(WALLET_CONNECT_V2_KIND, {
        logTag: '[WC v2]',
        notInitializedError: () =>
            new WalletConnectError(
                'The WalletConnect v2 handler was used before initialize()',
            ),
    })
    // Pending origins are keyed by PAIRING topic: the origin is known at
    // `pair()` and only has a record to live on once a session settles under
    // a different topic.
    const {
        requireContext,
        store,
        reportError,
        recordActivity,
        pendingOrigins,
    } = kit
    let client: Nullable<WalletKitClient> = null
    // Loaded in `initialize`, before `client`; whatever reaches `client`
    // reaches this too.
    let sdk: Nullable<WalletConnectSdk> = null
    let starting: Nullable<{
        generation: number
        promise: Promise<WalletKitClient>
    }> = null
    // The boot start is waiting on `startWhen`, still loading, or failed and
    // waiting to be retried; until it lands, the store is the only record of
    // the sessions.
    let isBootStartPending = false
    // Bumped by teardown, so a start that lands afterwards drops its client.
    let generation = 0
    let unbinders: (() => void)[] = []
    // Proposal id to its pairing topic and the networks its sheet showed, and
    // the once-only ledger: a proposal missing from here has been approved,
    // rejected or expired.
    const pendingProposals = new Map<
        number,
        { pairingId: string; networks: Map<ChainId, NetworkId[]> }
    >()
    // Request id to session topic: `session_request_expire` carries only the
    // id, and the registry addresses requests by connection. The namespace
    // lets an account switch withdraw only its own family's requests.
    const pendingRequests = new Map<
        number,
        { topic: string; namespace: string }
    >()
    // Pairings the caller gave up on. Tombstoned rather than forgotten,
    // because a slow dApp can still deliver a proposal on one and a sheet
    // appearing from nowhere is worse than a map entry per abandon.
    const abandonedPairings = new Set<string>()
    // Under way: the row already names the new account, the session may not yet.
    const accountChanges = new Set<{ id: ConnectionId }>()
    // Settled by pair() or a recovered record, even when the origin is none.
    const pairingsWithKnownOrigin = new Set<string>()

    const requireClient = (): WalletKitClient => {
        if (!client) {
            throw new WalletConnectError('WalletConnect v2 is unavailable')
        }
        return client
    }

    const requireSdk = (): WalletConnectSdk => {
        if (!sdk) {
            throw new WalletConnectError('WalletConnect v2 is unavailable')
        }
        return sdk
    }

    const bind = <E extends WalletKitEvent>(
        walletKit: WalletKitClient,
        event: E,
        listener: (args: WalletKitEventArguments[E]) => void,
    ): void => {
        walletKit.on(event, listener)
        unbinders.push(() => void walletKit.off(event, listener))
    }

    const bindEvents = (walletKit: WalletKitClient): void => {
        bind(walletKit, 'session_proposal', event => {
            void handleProposal(event).catch((error: unknown) => {
                reportError(error, pairingScope(event.params.pairingTopic))
            })
        })
        bind(walletKit, 'session_request', event => {
            void handleRequest(event).catch((error: unknown) => {
                reportError(error, connectionScope(event.topic))
            })
        })
        // The peer hung up: the record goes, whatever else is pending. No
        // context means teardown has run mid-emit, and throwing back into the
        // relay callback is worse than dropping a record the next `restore()`
        // reconciles anyway.
        bind(walletKit, 'session_delete', ({ topic }) => {
            kit.currentContext()?.onDisconnected(topic)
        })
        // WalletKit has already dropped the proposal; releasing ours is what
        // stops a sheet from outliving the answer window it had.
        bind(walletKit, 'proposal_expire', ({ id }) => {
            const pairingId = pendingProposals.get(id)?.pairingId
            if (pairingId === undefined) return
            pendingProposals.delete(id)
            releasePairing(pairingId)
            reportError(
                new WalletConnectInvalidSessionError(
                    'The connection request expired before it was answered',
                ),
                pairingScope(pairingId),
            )
        })
        // WalletKit has dropped the request, so any answer now fails with
        // "No matching key": the sheet has to go, and the user hears why.
        bind(walletKit, 'session_request_expire', ({ id }) => {
            const topic = pendingRequests.get(id)?.topic
            if (topic === undefined) return
            pendingRequests.delete(id)
            kit.currentContext()?.onRequestExpired(topic, String(id))
            reportError(
                new WalletConnectRequestExpiredError(),
                connectionScope(topic),
            )
        })
        // `session_authenticate` stays unbound on purpose. A dApp's
        // `authenticate()` sends a fallback `wc_sessionPropose` beside it, and
        // sign-client drops that fallback once the wallet has a listener for
        // the event, so binding one, even to reject, would refuse a pairing
        // that works today.
        bindExpirer(walletKit)
    }

    /**
     * WalletKit re-emits no `session_expire`, so core's expirer is the only
     * notice that a session died while the app was open. Without it the
     * settings list keeps showing a dApp that can no longer sign until the
     * next `restore()`.
     */
    const bindExpirer = (walletKit: WalletKitClient): void => {
        const listener = ({ target }: ExpirerExpiredEvent): void => {
            const topic = expiredTopic(target)
            if (topic === null) return
            void handleExpiry(topic).catch((error: unknown) => {
                logger.warn('[WC v2] handling a session expiry failed', {
                    connectionId: topic,
                    error,
                })
            })
        }
        const expiredEvent = requireSdk().expirerExpiredEvent
        walletKit.core.expirer.on(expiredEvent, listener)
        unbinders.push(
            () => void walletKit.core.expirer.off(expiredEvent, listener),
        )
    }

    /**
     * The topic an expiry names, if it names one: pending requests and
     * proposals expire under `id:<value>` instead, and both are already
     * covered by WalletKit's own events.
     */
    const expiredTopic = (target: string): Nullable<string> => {
        const [kind, value] = target.split(':')
        return kind === 'topic' && value ? value : null
    }

    // Pairings expire through the same channel and have no record, which is
    // exactly what tells the two apart.
    const handleExpiry = async (topic: string): Promise<void> => {
        const current = kit.currentContext()
        if (!current) return
        const stored = await current.store.get(topic)
        if (!stored || !isWalletConnectV2Connection(stored)) return
        current.onDisconnected(topic)
    }

    const connectableChains = (): WalletConnectV2Chain[] =>
        v2Chains().filter(({ chainId }) => isDappConnectEnabled(chainId))

    /**
     * One inbound signing request. The payload stays raw: the registry's
     * validator is what turns it into a typed operation, and the record is
     * re-read per request rather than snapshotted, so a disconnect that
     * already landed cannot be signed against.
     */
    const handleRequest = async (
        event: WalletKitSessionRequest,
    ): Promise<void> => {
        const { id, topic } = event
        const { method } = event.params.request
        logger.info('[WC v2] session_request received', { connectionId: topic })
        // Typed `any` on the event; nothing here reads into it.
        const rawParams: unknown = event.params.request.params

        const chain = v2ChainForCaip2(event.params.chainId)
        if (!chain) {
            refuseRequest(
                topic,
                id,
                'UNSUPPORTED_CHAINS',
                WalletConnectInvalidNetworkError.dappDriven(),
            )
            return
        }
        const { support, v2 } = chain

        const route = v2.handleRequest(method, rawParams)
        // Answered before the session lookup. Silent unless the route carries
        // a `failure`: otherwise it says only what the dApp asked for was wrong.
        if (route.kind === 'refused') {
            answerWithError(topic, id, route.error)
            if (route.failure === 'unsupported-method') {
                reportNamingDapp(
                    topic,
                    dappName =>
                        new WalletConnectUnsupportedMethodError(
                            dappName,
                            method,
                        ),
                )
            }
            return
        }
        if (route.kind === 'unsupported') {
            refuseRequest(topic, id, 'UNSUPPORTED_METHODS', null, {
                support,
                failure: 'unsupported-method',
            })
            reportNamingDapp(
                topic,
                dappName =>
                    new WalletConnectUnsupportedMethodError(dappName, method),
            )
            return
        }

        const stored = await store().get(topic)
        const record =
            stored && isWalletConnectV2Connection(stored) ? stored : null
        if (
            !record ||
            readRevokedTopics().has(topic) ||
            shouldRevokeForAccountRemoval?.(record)
        ) {
            refuseRequest(
                topic,
                id,
                'USER_DISCONNECTED',
                new WalletConnectInvalidSessionError('No session found'),
            )
            return
        }

        // A switch is judged by its target, which may belong to another chain
        // of the namespace: the dApp asks from whichever session chain it
        // believes it is on, and no dApp moves the wallet's selection.
        if (route.kind === 'switch-network') {
            handleSwitch(event, record, chain, route.caip2ChainId)
            return
        }

        // A session may be approved for several networks at once; only the
        // selected one's may sign, or a mainnet dApp could have a testnet
        // group signed while the wallet shows mainnet.
        const networkId = getNetworkId(chain.chainId)
        const activeChainId = support.caip2ChainIdFor(networkId)
        if (activeChainId === null || event.params.chainId !== activeChainId) {
            // Public data is a dApp's own background probe, which the user
            // never asked for and cannot act on.
            refuseRequest(
                topic,
                id,
                'UNSUPPORTED_CHAINS',
                route.kind === 'public-data'
                    ? null
                    : WalletConnectInvalidNetworkError.dappDriven(),
                { support, failure: 'unselected-chain' },
            )
            return
        }

        const authorizedAccounts = addressesOnChain(
            chain.chainId,
            record.accounts,
        )

        if (route.kind === 'public-data') {
            answerPublicData(
                topic,
                id,
                () => route.answer(authorizedAccounts, networkId),
                support,
            )
            return
        }

        // Without this the settings list, which sorts on `lastActiveAt`, stays
        // in approval order for the life of the session.
        recordActivity(topic)

        raiseRequest(event, record, chain, {
            type: route.type,
            params: route.params,
        })
    }

    const signableOnChain = (
        chainId: ChainId,
        addresses: readonly string[],
    ): string[] =>
        addressesOnChain(chainId, addresses).filter(
            address => !canSignWith || canSignWith(chainId, address),
        )

    /**
     * Resolves a switch target across every chain of the request's namespace.
     * A chain the session lacks must also be connectable, the rule a new
     * session is held to; one it already holds was consented to at approval.
     */
    const handleSwitch = (
        event: WalletKitSessionRequest,
        record: WalletConnectV2Connection,
        requestChain: WalletConnectV2Chain,
        caip2ChainId: string,
    ): void => {
        const { id, topic } = event
        const isHeld = sessionChainsOf(topic, requestChain.support).includes(
            caip2ChainId,
        )
        const target = chainServing(
            (isHeld ? v2Chains() : connectableChains()).filter(
                ({ support }) =>
                    support.namespace === requestChain.support.namespace,
            ),
            caip2ChainId,
        )
        const networkId =
            target?.support.networkForCaip2ChainId(caip2ChainId) ?? null
        if (!target || networkId === null) {
            refuseRequest(
                topic,
                id,
                'UNSUPPORTED_CHAINS',
                new WalletConnectUnsupportedNetworkError(
                    record.name,
                    caip2ChainId.slice(caip2ChainId.indexOf(':') + 1),
                ),
                {
                    support: requestChain.support,
                    failure: 'unrecognized-chain',
                },
            )
            return
        }
        if (networkId !== getNetworkId(target.chainId)) {
            // Silent: dApps switch on their own right after connecting, and
            // only the user's developer-mode setting can move the selection.
            // The dApp gets 4901 and shows its own wrong-network state.
            refuseRequest(topic, id, 'UNSUPPORTED_CHAINS', null, {
                support: target.support,
                failure: 'unselected-chain',
            })
            return
        }

        if (
            !isHeld &&
            signableOnChain(target.chainId, record.accounts).length === 0
        ) {
            refuseRequest(topic, id, 'UNSUPPORTED_CHAINS', null, {
                support: target.support,
                failure: 'unauthorized-account',
            })
            return
        }

        recordActivity(topic)

        if (isHeld) {
            announceChain(topic, target, networkId)
            answerSwitch(topic, id, target.support)
            return
        }
        raiseRequest(
            event,
            record,
            target,
            { type: 'switch-network', params: { networkId } },
            () => applySwitch(record, target, networkId),
        )
    }

    /**
     * Hands a request to the signing pipeline. `onSwitchApproved` runs after
     * the user approves a switch and before the dApp is answered, so a failure declines
     * the dApp rather than answering success.
     */
    const raiseRequest = (
        event: WalletKitSessionRequest,
        record: WalletConnectV2Connection,
        chain: WalletConnectV2Chain,
        rawOperation: { type: WalletOperationType; params: unknown },
        onSwitchApproved?: () => Promise<void>,
    ): void => {
        const { id, topic } = event
        const { support } = chain

        const respond = async (
            response: WalletKitJsonRpcResponse,
        ): Promise<void> => {
            // Deliberately unguarded: the rejection IS how the signing
            // pipeline learns the answer never landed, and the registry's
            // once-only guard releases on it so a retry can still answer.
            await requireClient().respondSessionRequest({ topic, response })
            pendingRequests.delete(id)
        }

        pendingRequests.set(id, { topic, namespace: support.namespace })
        requireContext().onMessage({
            kind: 'request',
            chainId: chain.chainId,
            connectionId: topic,
            correlationId: String(id),
            sourceType: 'walletconnect',
            authorizedAccounts: addressesOnChain(
                chain.chainId,
                record.accounts,
            ),
            // The approval-time snapshot, not the live session metadata a
            // dApp can update; it is the anti-spoofing `sourceMetadata`. The
            // origin verdict is this request's own, never a stored one.
            peer: {
                ...record.peer,
                verification: toPeerVerification(event.verifyContext),
            },
            verifiedOrigin: record.origin?.requesterOrigin,
            rawOperation,
            respond: async result => {
                if (result.type === 'switch-network') await onSwitchApproved?.()
                await respond({
                    id,
                    jsonrpc: '2.0',
                    result: support.toWireResult(result),
                })
            },
            reject: async error => {
                const failure = dappRequestFailureOf(error)
                const wireCode = dappRequestWireCodeOf(error)
                await respond({
                    id,
                    jsonrpc: '2.0',
                    error: {
                        code:
                            wireCode ??
                            (failure && support.toWireErrorCode?.(failure)) ??
                            JSON_RPC_SERVER_ERROR,
                        message:
                            wireCode !== undefined &&
                            error.name === 'DappRequestCodedError'
                                ? error.message.slice(0, MAX_ERROR_LENGTH)
                                : sanitizeErrorForWebview(
                                      error,
                                      dappRelayableErrorNames(chain.chainId),
                                  ),
                    },
                })
            },
        })
    }

    // The record is the only trusted source of the dApp's name; a request
    // with no record has nobody to tell the user about.
    const reportNamingDapp = (
        topic: string,
        build: (dappName: string) => Error,
    ): void => {
        void (async () => {
            const stored = await store().get(topic)
            if (!stored || !isWalletConnectV2Connection(stored)) return
            reportError(build(stored.name), connectionScope(topic))
        })().catch((error: unknown) => {
            logger.warn('[WC v2] reporting a refused request failed', {
                connectionId: topic,
                error,
            })
        })
    }

    // Fire and forget, like a refusal: the peer times out if it cannot be delivered.
    const answerWithError = (
        topic: string,
        id: number,
        error: { code: number; message: string },
    ): void => {
        if (!client) return
        void client
            .respondSessionRequest({
                topic,
                response: { id, jsonrpc: '2.0', error },
            })
            .catch((deliveryError: unknown) => {
                logger.warn('[WC v2] error delivery failed', {
                    connectionId: topic,
                    correlationId: String(id),
                    error: deliveryError,
                })
            })
    }

    /**
     * Replaces one namespace of a live session, and throws unless the session
     * holds the result: sign-client puts the old namespaces back and still
     * resolves when the relay did not take the update. `acknowledged()` is not
     * awaited: a backgrounded dApp may never ack.
     */
    const updateSessionNamespace = async (
        session: WalletKitSession,
        key: string,
        namespace: WalletKitSession['namespaces'][string],
    ): Promise<void> => {
        const walletKit = requireClient()
        const { topic } = session
        const before = session.namespaces[key].accounts
        await walletKit.updateSession({
            topic,
            namespaces: { ...session.namespaces, [key]: namespace },
        })
        const live = walletKit.getActiveSessions()[
            topic
        ] as Optional<WalletKitSession>
        if (!live) {
            throw new WalletConnectInvalidSessionError('No session found')
        }
        // Not an exact match: another update may have landed on top of this one.
        const held = new Set(live.namespaces[key]?.accounts)
        const isTaken =
            namespace.accounts.every(account => held.has(account)) &&
            before.every(
                account =>
                    namespace.accounts.includes(account) || !held.has(account),
            )
        if (!isTaken) {
            throw new WalletConnectError(
                'The dApp could not be told about the change',
            )
        }
    }

    /**
     * Adds `caip2` to the session's namespace for `chain`, for the addresses
     * the session already holds on it that can sign there, and never a new
     * account.
     */
    const includeChainInSession = async (
        record: WalletConnectV2Connection,
        chain: WalletConnectV2Chain,
        caip2: string,
    ): Promise<void> => {
        const signable = signableOnChain(chain.chainId, record.accounts)
        if (signable.length === 0) {
            throw new ConnectionsError(
                'unauthorized-account',
                'The wallet cannot sign for this session on that chain',
            )
        }
        const session = requireClient().getActiveSessions()[
            record.id
        ] as Optional<WalletKitSession>
        const namespace = session?.namespaces[
            chain.support.namespace
        ] as Optional<WalletKitSession['namespaces'][string]>
        if (!session || !namespace) {
            throw new WalletConnectInvalidSessionError('No session found')
        }
        if (namespace.chains?.includes(caip2)) return

        await updateSessionNamespace(session, chain.support.namespace, {
            ...namespace,
            chains: [...(namespace.chains ?? []), caip2],
            accounts: dedupe([
                ...namespace.accounts,
                ...signable.map(address => toCaip10Account(caip2, address)),
            ]),
        })

        // Re-read: `recordActivity` may have written since the caller's copy,
        // and a disconnect may have removed the record.
        const stored = await store().get(record.id)
        if (!stored || !isWalletConnectV2Connection(stored)) {
            throw new WalletConnectInvalidSessionError('No session found')
        }
        await store().upsert({
            ...stored,
            metadata: {
                ...stored.metadata,
                chains: dedupe([...stored.metadata.chains, caip2]),
            },
        })
    }

    const sessionChainsOf = (
        topic: string,
        support: WalletConnectSupport,
    ): string[] => {
        const session = client?.getActiveSessions()[
            topic
        ] as Optional<WalletKitSession>
        return session?.namespaces[support.namespace]?.chains ?? []
    }

    // Fire and forget, like a refusal: the peer times out if it cannot be delivered.
    const answerSwitch = (
        topic: string,
        id: number,
        support: WalletConnectSupport,
    ): void => {
        if (!client) return
        void client
            .respondSessionRequest({
                topic,
                response: {
                    id,
                    jsonrpc: '2.0',
                    result: support.toWireResult({ type: 'switch-network' }),
                },
            })
            .catch((error: unknown) => {
                logger.warn('[WC v2] answering a switch request failed', {
                    connectionId: topic,
                    correlationId: String(id),
                    error,
                })
            })
    }

    /**
     * Runs once the user approves adding the chain. Throws if the selection
     * moved while the prompt was open, so the dApp is declined rather than
     * pointed at a network whose requests would be refused.
     */
    const applySwitch = async (
        record: WalletConnectV2Connection,
        chain: WalletConnectV2Chain,
        networkId: NetworkId,
    ): Promise<void> => {
        const caip2 = chain.support.caip2ChainIdFor(networkId)
        if (caip2 === null || getNetworkId(chain.chainId) !== networkId) {
            throw WalletConnectInvalidNetworkError.dappDriven()
        }
        await includeChainInSession(record, chain, caip2)
        announceChain(record.id, chain, networkId)
    }

    // Never surfaced to the user: the dApp asks unprompted, and a refusal
    // only leaves what it asked about unknown. Only an absent answer refuses,
    // so a falsy result still reaches the dApp. Only a chain's own wire code
    // carries the error's message; anything else could name wallet internals.
    const answerPublicData = (
        topic: string,
        id: number,
        answer: () => Nullable<unknown> | Promise<Nullable<unknown>>,
        support: WalletConnectSupport,
    ): void => {
        if (!client || !sdk) return
        const activeClient = client
        void Promise.resolve()
            .then(answer)
            .then(
                (result): WalletKitJsonRpcResponse =>
                    result === null || result === undefined
                        ? refusalResponse(id, 'UNSUPPORTED_CHAINS', {
                              support,
                              failure: 'unselected-chain',
                          })
                        : { id, jsonrpc: '2.0', result },
                (error: unknown): WalletKitJsonRpcResponse => {
                    const refusal = toError(error)
                    const wireCode = dappRequestWireCodeOf(refusal)
                    return {
                        id,
                        jsonrpc: '2.0',
                        error:
                            wireCode !== undefined &&
                            refusal.name === 'DappRequestCodedError'
                                ? {
                                      code: wireCode,
                                      message: refusal.message.slice(
                                          0,
                                          MAX_ERROR_LENGTH,
                                      ),
                                  }
                                : {
                                      code: JSON_RPC_INTERNAL_ERROR,
                                      message: 'Internal error',
                                  },
                    }
                },
            )
            .then(response =>
                activeClient.respondSessionRequest({ topic, response }),
            )
            .catch((deliveryError: unknown) => {
                logger.warn('[WC v2] public data delivery failed', {
                    connectionId: topic,
                    correlationId: String(id),
                    error: deliveryError,
                })
            })
    }

    /**
     * The SDK's refusal, unless the namespace maps `wire.failure` to a code of
     * its own: a namespace's dApps may read only the codes their standard names.
     */
    const refusalResponse = (
        id: number,
        key: 'UNSUPPORTED_METHODS' | 'UNSUPPORTED_CHAINS' | 'USER_DISCONNECTED',
        wire?: { support: WalletConnectSupport; failure: DappRequestFailure },
    ): WalletKitJsonRpcResponse => {
        const sdkError = requireSdk().getSdkError(key)
        const code = wire?.support.toWireErrorCode?.(wire.failure)
        return {
            id,
            jsonrpc: '2.0',
            error:
                code === undefined
                    ? sdkError
                    : { code, message: sdkError.message },
        }
    }

    /**
     * Refuses a request in the namespace's own terms. Fire and forget: the
     * peer times out if the refusal cannot be delivered, and nothing upstream
     * is waiting on it.
     */
    const refuseRequest = (
        topic: string,
        id: number,
        key: 'UNSUPPORTED_METHODS' | 'UNSUPPORTED_CHAINS' | 'USER_DISCONNECTED',
        error: Nullable<Error>,
        wire?: { support: WalletConnectSupport; failure: DappRequestFailure },
    ): void => {
        if (client && sdk) {
            void client
                .respondSessionRequest({
                    topic,
                    response: refusalResponse(id, key, wire),
                })
                .catch((deliveryError: unknown) => {
                    logger.warn('[WC v2] refusal delivery failed', {
                        connectionId: topic,
                        correlationId: String(id),
                        error: deliveryError,
                    })
                })
        }
        if (error) {
            reportError(error, connectionScope(topic))
            return
        }
        logger.debug('[WC v2] refused a request', {
            connectionId: topic,
            correlationId: String(id),
            reason: wire?.failure ?? key,
        })
    }

    /**
     * Claims a proposal, or throws if something already answered it. The claim
     * happens BEFORE the transport work so a double-tap cannot approve twice;
     * a failed approval hands it back, since the user must be able to retry
     * Connect.
     */
    const claimProposal = (id: number) => {
        const pending = pendingProposals.get(id)
        if (pending === undefined) {
            throw new WalletConnectInvalidSessionError(
                'This connection request has already been answered',
            )
        }
        pendingProposals.delete(id)
        return pending
    }

    const pendingProposalIdsOf = (pairingId: string): number[] =>
        [...pendingProposals]
            .filter(([, pending]) => pending.pairingId === pairingId)
            .map(([id]) => id)

    // The user's answer to one proposal settles its pairing, so the others must
    // not report an expiry, or release a pairing that was approved.
    const forgetProposals = (ids: readonly number[]): void => {
        for (const id of ids) pendingProposals.delete(id)
    }

    const approveProposal = async (input: {
        id: number
        proposal: WalletKitSessionProposal['params']
        accounts: string[]
    }): Promise<Connection> => {
        if (input.accounts.length === 0) {
            // Before the claim: the library would refuse this too, and it is
            // the caller's bug, not the user's answer.
            throw new WalletConnectError(
                'Approving a WalletConnect session needs at least one account',
            )
        }
        const pending = claimProposal(input.id)
        try {
            const connection = await settleProposal(input, pending)
            forgetProposals(pendingProposalIdsOf(pending.pairingId))
            return connection
        } catch (error) {
            // Everything from here to the record write can throw — the
            // namespace build, the relay, a session naming no usable account.
            // The proposal goes back so a second Connect works.
            pendingProposals.set(input.id, pending)
            reportError(error, pairingScope(pending.pairingId))
            throw error
        }
    }

    const settleProposal = async (
        input: {
            id: number
            proposal: WalletKitSessionProposal['params']
            accounts: string[]
        },
        {
            pairingId,
            networks: shown,
        }: {
            pairingId: string
            networks: ReadonlyMap<ChainId, readonly NetworkId[]>
        },
    ): Promise<Connection> => {
        const walletKit = requireClient()
        // Re-read: the capability may have flipped since the sheet opened.
        const chains = connectableChains()
        if (chains.length === 0) {
            throw new WalletConnectError(
                'WalletConnect v2 has no connectable chain',
            )
        }

        // The selection moved under the open sheet: granting now would hand
        // the dApp networks the user never saw. A chain that flipped off is
        // simply left out below.
        const isMoved = chains.some(chain => {
            const seen = shown.get(chain.chainId) ?? []
            const granted = requestedNetworks(
                chain,
                input.proposal,
                getNetworkId,
            )
            return (
                granted.length !== seen.length ||
                granted.some((network, index) => network !== seen[index])
            )
        })
        if (isMoved) throw WalletConnectInvalidNetworkError.dappDriven()

        // A required chain whose capability flipped off while the sheet was
        // open is no longer in `chains`, so it never reaches `uncovered` below.
        const refusal = screenRequiredNamespaces(
            chains,
            input.proposal.requiredNamespaces,
            getNetworkId,
        )
        if (refusal) {
            throw new WalletConnectError(
                `The proposal is no longer supported: ${refusal}`,
            )
        }

        const supportedNamespaces = supportedNamespacesFor(
            chains,
            input.proposal,
            input.accounts,
            getNetworkId,
            canSignWith,
        )
        // Typed and terminal: the library's own refusal is a plain Error the
        // sheet would report as a network failure, and with no account on the
        // chain a retry can never succeed. Per chain, since one sharing the
        // namespace may be covered while another required one is not.
        const uncovered = chains.find(({ support }) => {
            const required = input.proposal.requiredNamespaces
            if (
                !Object.keys(required).some(key =>
                    isChainNamespaceKey(support, key),
                )
            ) {
                return false
            }
            if (!(support.namespace in supportedNamespaces)) return true
            const held = supportedNamespaces[support.namespace].chains
            return requestedChains(support, required).some(
                caip2 =>
                    support.networkForCaip2ChainId(caip2) !== null &&
                    !held.includes(caip2),
            )
        })
        if (uncovered) {
            throw new WalletConnectError(
                `No approved account on the required ${uncovered.support.namespace} chain`,
            )
        }

        const namespaces = requireSdk().buildApprovedNamespaces({
            proposal: input.proposal,
            supportedNamespaces,
        })

        const session = await walletKit.approveSession({
            id: input.id,
            namespaces,
        })

        try {
            const existing = await store().get(session.topic)
            const record = toConnection(
                session,
                existing && isWalletConnectV2Connection(existing)
                    ? existing
                    : null,
                pendingOrigins.get(pairingId),
            )
            if (!record) {
                throw new WalletConnectInvalidSessionError(
                    'The approved session names no account this wallet can sign for',
                )
            }
            const approvedAt = Date.now()
            const approved: WalletConnectV2Connection = {
                ...record,
                lastActiveAt: approvedAt,
                accountsGrantedAt: withAccountsGranted(
                    record.accountsGrantedAt,
                    record.accounts,
                    approvedAt,
                ),
            }
            // Kept until the pairing is released: an approved pairing stays
            // live, and a later proposal on it must still name its page.
            await store().upsert(approved)
            for (const { chain, networkId } of announcementsFor(
                chains,
                input.proposal,
                session,
            )) {
                announceChain(session.topic, chain, networkId)
            }
            return approved
        } catch (error) {
            // The session settled, so the dApp believes it is connected: left
            // alive it would be a session with no record — invisible in
            // settings and unanswerable when it sends a request.
            await revokeSession(session.topic)
            throw error
        }
    }

    const rejectProposal = async (
        id: number,
        reason?: string,
    ): Promise<void> => {
        const { pairingId } = claimProposal(id)
        const others = pendingProposalIdsOf(pairingId)
        await deliverRejection(id, 'USER_REJECTED', reason, pairingId)
        // Only now: a caller declining several at once answers each of them.
        forgetProposals(others)
        releasePairing(pairingId)
    }

    /**
     * Everything a pairing that can no longer produce a session holds: the
     * origin it carried in, and the pairing itself — left live, it lets a
     * persistent dApp re-propose and pop a sheet from nowhere, and a second
     * proposal on it would approve with no origin.
     */
    const releasePairing = (pairingId: string): void => {
        pendingOrigins.forget(pairingId)
        pairingsWithKnownOrigin.delete(pairingId)
        expirePairing(pairingId)
    }

    // Fire and forget: a relay that will not take the delete must not turn a
    // delivered rejection into a failure the user sees.
    const expirePairing = (pairingId: string): void => {
        void client?.core.pairing
            .disconnect({ topic: pairingId })
            .catch((error: unknown) => {
                logger.warn('[WC v2] expiring a pairing failed', {
                    pairingId,
                    error,
                })
            })
    }

    const deliverRejection = async (
        id: number,
        key: 'USER_REJECTED' | ProposalRefusal,
        reason: Optional<string>,
        pairingId: string,
    ): Promise<void> => {
        try {
            const sdkError = requireSdk().getSdkError(key)
            await requireClient().rejectSession({
                id,
                reason: reason ? { ...sdkError, message: reason } : sdkError,
            })
        } catch (error) {
            // Never trap a user who declined behind a dead relay; the dApp
            // times out instead.
            reportError(
                new WalletConnectError(
                    "Couldn't notify the dApp of the rejection. It may keep waiting until it times out.",
                    error instanceof Error ? error : undefined,
                ),
                pairingScope(pairingId),
            )
        }
    }

    /**
     * Ends a settled session with the peer. Never throws: every caller has
     * already decided the session is over, and a dead relay must not undo
     * that. Resolves whether the relay took it.
     */
    const endSession = async (topic: string): Promise<boolean> => {
        try {
            // Started if need be: a session ended only in the store would be
            // restored from the relay the moment the client starts.
            const walletKit = await ensureClient()
            await walletKit.disconnectSession({
                topic,
                reason: requireSdk().getSdkError('USER_DISCONNECTED'),
            })
            return true
        } catch (error) {
            logger.warn('[WC v2] disconnecting a session failed', {
                connectionId: topic,
                error,
            })
            return false
        }
    }

    const readRevokedTopics = (): Set<string> => {
        const raw = keyValueStorage.getJSON<unknown>(REVOKED_TOPICS_KEY)
        return new Set(
            Array.isArray(raw)
                ? raw.filter(
                      (topic): topic is string => typeof topic === 'string',
                  )
                : [],
        )
    }

    const writeRevokedTopics = (topics: Set<string>): void => {
        if (topics.size === 0) keyValueStorage.removeItem(REVOKED_TOPICS_KEY)
        else keyValueStorage.setJSON(REVOKED_TOPICS_KEY, [...topics])
    }

    const markRevoked = (topic: string): void => {
        writeRevokedTopics(readRevokedTopics().add(topic))
    }

    const endRevokedSession = async (topic: string): Promise<void> => {
        if (!(await endSession(topic))) return
        const revoked = readRevokedTopics()
        revoked.delete(topic)
        writeRevokedTopics(revoked)
    }

    // Persist before sending the end: a crash during delivery must not
    // restore a session the user already disconnected.
    const revokeSession = async (topic: string): Promise<void> => {
        markRevoked(topic)
        await endRevokedSession(topic)
    }

    // Pending origins die with the process while WalletKit keeps the pairing;
    // a live session on it still carries the origin its approval stored.
    const recoverPairingOrigin = async (
        pairingId: string,
    ): Promise<boolean> => {
        const sessions = Object.values(
            client?.getActiveSessions() ?? {},
        ).filter(session => session.pairingTopic === pairingId)
        if (sessions.length === 0) return false
        const stored = await storedById()
        const record = sessions
            .map(session => stored.get(session.topic))
            .find(Boolean)
        if (!record) return false
        pendingOrigins.remember(pairingId, record.origin)
        pairingsWithKnownOrigin.add(pairingId)
        return true
    }

    const handleProposal = async (
        event: WalletKitSessionProposal,
    ): Promise<void> => {
        const { id, params } = event
        const pairingId = params.pairingTopic

        if (abandonedPairings.has(pairingId)) {
            logger.debug('[WC v2] dropped a proposal on an abandoned pairing', {
                pairingId,
            })
            return
        }

        // A pairing approved in an earlier run: its origin comes back from its
        // session's record, or the proposal cannot say which page it is for.
        if (
            !pairingsWithKnownOrigin.has(pairingId) &&
            client?.core.pairing
                .getPairings()
                .some(({ topic, active }) => topic === pairingId && active) &&
            !(await recoverPairingOrigin(pairingId))
        ) {
            await deliverRejection(id, 'USER_REJECTED', undefined, pairingId)
            releasePairing(pairingId)
            reportError(
                new WalletConnectError(
                    'This connection request came from an earlier pairing. Start a new connection from the dApp.',
                ),
                pairingScope(pairingId),
            )
            return
        }

        const chains = connectableChains()
        if (chains.length === 0) {
            await deliverRejection(
                id,
                'UNSUPPORTED_CHAINS',
                undefined,
                pairingId,
            )
            releasePairing(pairingId)
            reportError(
                new WalletConnectInvalidNetworkError(),
                pairingScope(pairingId),
            )
            return
        }

        const refusal = screenRequiredNamespaces(
            chains,
            params.requiredNamespaces,
            getNetworkId,
        )
        if (refusal) {
            await deliverRejection(id, refusal, undefined, pairingId)
            releasePairing(pairingId)
            reportError(
                refusalErrorOf(
                    refusal,
                    servedIdsNamed(chains, params.requiredNamespaces),
                    caip2 => isSelectedNetwork(chains, caip2, getNetworkId),
                ),
                pairingScope(pairingId),
            )
            return
        }

        const offered = chains.flatMap(chain => {
            const chainNetworks = requestedNetworks(chain, params, getNetworkId)
            return chainNetworks.length === 0
                ? []
                : [{ chain, networks: chainNetworks }]
        })
        const networks = offered.flatMap(({ networks: own }) => own)
        if (networks.length === 0) {
            // Surfacing it would offer the user a session that cannot be
            // built: no chain the dApp named is a selected network. Naming one
            // Pera serves on the other mode is something the user can fix.
            await deliverRejection(
                id,
                'UNSUPPORTED_CHAINS',
                undefined,
                pairingId,
            )
            releasePairing(pairingId)
            const { served } = servedIdsNamed(
                chains,
                params.requiredNamespaces,
                params.optionalNamespaces,
            )
            reportError(
                served.length > 0
                    ? new WalletConnectUnselectedNetworkError()
                    : new WalletConnectUnsupportedChainsError(),
                pairingScope(pairingId),
            )
            return
        }

        // Public-data methods are answered unprompted, not a permission to show.
        const methods = dedupe(
            offered.flatMap(({ chain }) =>
                [
                    ...requestedMethods(
                        chain.support,
                        params.requiredNamespaces,
                    ),
                    ...requestedMethods(
                        chain.support,
                        params.optionalNamespaces,
                    ),
                ].filter(method => chain.v2.signingMethods.includes(method)),
            ),
        )
        const peer: ConnectionPeer = {
            ...toPeer(params.proposer.metadata),
            verification: toPeerVerification(event.verifyContext),
        }

        // Before the proposal is tracked: a torn-down handler has nobody to
        // answer it, and a tracked one would then never be released.
        const { onProposal } = requireContext()
        pendingProposals.set(id, {
            pairingId,
            networks: new Map(
                offered.map(({ chain, networks: own }) => [chain.chainId, own]),
            ),
        })
        const requesterOrigin = pendingOrigins.get(pairingId)?.requesterOrigin
        const proposal: ConnectionProposal = {
            kind: WALLET_CONNECT_V2_KIND,
            proposalId: String(id),
            pairingId,
            peer,
            ...(requesterOrigin ? { requesterOrigin } : {}),
            requested: {
                networks,
                chains: offered.map(({ chain }) => chain.chainId),
                // Only the chain's own ids: chains sharing a namespace each
                // see every required id of it.
                requiredChains: offered
                    .filter(({ chain }) =>
                        requestedChains(
                            chain.support,
                            params.requiredNamespaces,
                        ).some(
                            caip2 =>
                                chain.support.networkForCaip2ChainId(caip2) !==
                                null,
                        ),
                    )
                    .map(({ chain }) => chain.chainId),
                methods,
            },
            // Seconds on the wire, milliseconds on the interface.
            expiresAt: params.expiryTimestamp * 1000,
            approve: accounts =>
                approveProposal({ id, proposal: params, accounts }),
            reject: reason => rejectProposal(id, reason),
        }
        onProposal(proposal)
    }

    /**
     * A complete record or nothing: the guard requires all four metadata
     * fields, so a partial upsert makes the row vanish from every read and
     * reconciliation then drops it.
     */
    const toConnection = (
        session: WalletKitSession,
        existing: Nullable<WalletConnectV2Connection>,
        /** From `pair()`; a re-approval without one keeps the stored origin. */
        origin?: ConnectionOrigin,
    ): Nullable<WalletConnectV2Connection> => {
        const namespaces = v2Chains().flatMap(({ support, v2 }) => {
            const namespace = session.namespaces[support.namespace]
            return namespace ? [{ support, v2, namespace }] : []
        })
        if (namespaces.length === 0) {
            // Pera approves nothing outside its own namespaces, so this is a
            // session it cannot serve; omitted, which is what deletes it.
            logger.warn('[WC v2] session has no matching chain namespace', {
                connectionId: session.topic,
            })
            return null
        }

        const parsedByNamespace = namespaces.map(
            ({ support, v2, namespace }) => ({
                support,
                v2,
                namespace,
                parsed: namespace.accounts.flatMap(account => {
                    const caip10 = parseCaip10AccountIn(support, account)
                    return caip10 === null ? [] : [caip10]
                }),
            }),
        )
        const accounts = dedupe(
            parsedByNamespace.flatMap(({ parsed }) =>
                parsed.map(({ address }) => address),
            ),
        )
        if (accounts.length === 0) {
            // A session authorised for no address can sign nothing, and would
            // show in settings as a dApp connected to no account.
            logger.warn('[WC v2] session has no usable approved accounts', {
                connectionId: session.topic,
            })
            return null
        }

        const peer = toPeer(session.peer.metadata)
        const now = Date.now()
        const resolvedOrigin = origin ?? existing?.origin

        return {
            id: session.topic,
            kind: WALLET_CONNECT_V2_KIND,
            name: existing?.name ?? peer.name,
            peer,
            accounts,
            status: 'active',
            // Milliseconds, unlike the session's `expiry`. Carried from the
            // stored record so the settings list does not reorder every boot.
            createdAt: existing?.createdAt ?? now,
            lastActiveAt: existing?.lastActiveAt ?? now,
            ...(existing?.accountsGrantedAt
                ? { accountsGrantedAt: existing.accountsGrantedAt }
                : {}),
            metadata: {
                topic: session.topic,
                // A namespace's `chains` is absent, or empty, when its key is
                // itself a chain id, in which case the accounts carry the only
                // copy. An empty list matches no network, so the record would
                // be invisible to `matchesChainScope`.
                chains: dedupe(
                    parsedByNamespace.flatMap(({ namespace, parsed }) =>
                        namespace.chains?.length
                            ? namespace.chains
                            : parsed.map(({ chainId }) => chainId),
                    ),
                ),
                // Settings shows these as granted, so like the connect sheet
                // they are only the prompting methods: a listed `eth_sign` is
                // refused per call and must not read as blind signing allowed.
                methods: dedupe(
                    parsedByNamespace.flatMap(({ namespace, v2 }) =>
                        namespace.methods.filter(method =>
                            v2.signingMethods.includes(method),
                        ),
                    ),
                ),
                // Seconds, as WalletKit reports it.
                expiry: session.expiry,
            },
            ...(resolvedOrigin ? { origin: resolvedOrigin } : {}),
        }
    }

    const storedById = async (): Promise<
        Map<ConnectionId, WalletConnectV2Connection>
    > => {
        const records = await store().list()
        return new Map(
            records
                .filter(isWalletConnectV2Connection)
                .map(record => [record.id, record]),
        )
    }

    const restorableConnections = (
        records: WalletConnectV2Connection[],
        revoked: Set<string>,
        stored: ReadonlyMap<string, WalletConnectV2Connection>,
    ): WalletConnectV2Connection[] => {
        const revokedCount = revoked.size
        const kept = records.filter(({ id, accounts }) => {
            if (revoked.has(id)) return false
            // A WalletKit-only row has no wallet-recorded approval time.
            const removed = shouldRevokeForAccountRemoval?.({
                accounts,
                createdAt: stored.get(id)?.createdAt ?? 0,
                accountsGrantedAt: stored.get(id)?.accountsGrantedAt,
            })
            if (!removed) return true
            revoked.add(id)
            return false
        })
        // The relay may not have started when a cached connection is dropped.
        if (revoked.size !== revokedCount) writeRevokedTopics(revoked)
        return kept
    }

    /**
     * WalletKit's active sessions ARE the answer: it expires sessions while the
     * app is closed, so one missing from `getActiveSessions()` must disappear
     * from the store, and omitting it here is exactly how that happens. A
     * restore that merged with stored records would keep dead dApps in
     * settings forever.
     */
    const restore = async (): Promise<WalletConnectV2Connection[]> => {
        // Reporting no sessions here would read as "prune every v2 row".
        if (isBootStartPending) {
            const stored = await storedById()
            if (isBootStartPending) {
                return restorableConnections(
                    [...stored.values()],
                    readRevokedTopics(),
                    stored,
                )
            }
        }
        const walletKit = client
        // No client means v2 is unavailable, so it claims no connections and
        // reconciliation prunes whatever v2 rows are left over.
        if (!walletKit) return []

        if (v2Chains().length === 0) {
            // Unlike "no client", this is a bootstrap ordering bug: the chain
            // must register before any handler's `restore()` runs. Returning
            // `[]` here would read to reconciliation as "prune every v2 row",
            // wiping every session over what is recoverable by registering
            // the chain and retrying.
            throw new WalletConnectError(
                'WalletConnect v2 restore ran before a chain adapter was registered',
            )
        }

        const existing = await storedById()
        const now = Date.now()
        const restored: WalletConnectV2Connection[] = []
        const idle: WalletConnectV2Connection[] = []
        const sessions = walletKit.getActiveSessions()
        const revokedTopics = readRevokedTopics()
        const candidates = Object.values(sessions).flatMap(session => {
            if (revokedTopics.has(session.topic)) return []
            const record = toConnection(
                session,
                existing.get(session.topic) ?? null,
            )
            return record ? [record] : []
        })
        for (const record of restorableConnections(
            candidates,
            revokedTopics,
            existing,
        )) {
            if (isIdleSession(record, now)) idle.push(record)
            else restored.push(record)
        }
        const revoked = [...revokedTopics].filter(topic => topic in sessions)
        // Omitting a record deletes it, so one the relay did not take is kept:
        // WalletKit would otherwise hand the live session back next launch with
        // no stored dates, restarting its idle clock. Bounded so a dead relay
        // costs a retry, not the boot.
        const ended = await Promise.all(
            idle.map(record => {
                logger.warn('[WC v2] ending an idle session', {
                    connectionId: record.id,
                })
                return withTimeout(
                    endSession(record.id),
                    IDLE_END_TIMEOUT_MS,
                    'ending an idle WalletConnect v2 session',
                ).catch(() => false)
            }),
        )
        idle.forEach((record, index) => {
            if (!ended[index]) restored.push(record)
        })
        const revokedEnded = await Promise.all(
            revoked.map(topic =>
                withTimeout(
                    endSession(topic),
                    IDLE_END_TIMEOUT_MS,
                    'ending a revoked WalletConnect v2 session',
                ).catch(() => false),
            ),
        )
        // Re-read: a disconnect may have revoked another topic meanwhile.
        const live = walletKit.getActiveSessions()
        const stillRevoked = readRevokedTopics()
        for (const topic of stillRevoked) {
            if (!(topic in live)) stillRevoked.delete(topic)
        }
        revoked.forEach((topic, index) => {
            if (revokedEnded[index]) stillRevoked.delete(topic)
        })
        writeRevokedTopics(stillRevoked)
        return restored.filter(({ id }) => id in live && !stillRevoked.has(id))
    }

    /**
     * Unbinds and closes the current client, leaving `context` alone. The relay
     * close is awaited because two clients on one relay double every inbound
     * frame, and both `teardown` and a repeat `initialize` have to be sure the
     * old socket is gone before the next one opens.
     */
    const releaseClient = async (): Promise<void> => {
        for (const unbind of unbinders) unbind()
        unbinders = []
        const walletKit = client
        client = null
        if (walletKit) await closeClient(walletKit)
    }

    const closeClient = async (walletKit: WalletKitClient): Promise<void> => {
        try {
            await walletKit.core.relayer.transportClose()
        } catch (error) {
            // A socket that will not close cleanly is still gone once the
            // client is dropped; a rejection here must not fail teardown.
            logger.warn('[WC v2] relay transport close failed', { error })
        }
        // Closing the transport leaves the heartbeat pulsing, and the expirer
        // it drives persists into the same namespace the next client owns.
        walletKit.core.heartbeat.stop()
    }

    // The OS suspends the relay socket in the background and core has no
    // foreground hook of its own, so a request sent meanwhile would wait at the
    // relay until the SDK's timers notice the dead socket.
    let relayRestart: Nullable<Promise<void>> = null
    const ensureRelayConnected = (
        walletKit: WalletKitClient,
    ): Promise<void> => {
        if (walletKit.core.relayer.connected) return Promise.resolve()
        relayRestart ??= walletKit.core.relayer
            .restartTransport()
            .catch((error: unknown) => {
                logger.warn('[WC v2] relay reconnect failed', { error })
            })
            .finally(() => {
                relayRestart = null
            })
        return relayRestart
    }

    const startClient = (): Promise<WalletKitClient> => {
        if (client) return Promise.resolve(client)
        if (starting?.generation === generation) return starting.promise
        const startedIn = generation
        const overtaken = starting?.promise
        const promise = (async () => {
            // Torn down mid-load, it still closes its own client; starting
            // before that would put two clients on one relay.
            await overtaken?.catch(() => undefined)
            sdk = await loadWalletConnectSdk()
            const walletKit = await createWalletKit({
                projectId,
                storage: createWalletConnectV2Storage(keyValueStorage),
            })
            if (startedIn !== generation) {
                await closeClient(walletKit)
                throw new WalletConnectError(
                    'WalletConnect v2 was torn down while starting',
                )
            }
            client = walletKit
            bindEvents(walletKit)
            unbinders.push(
                startReconnectSweep(() => {
                    void ensureRelayConnected(walletKit)
                }),
            )
            return walletKit
        })().finally(() => {
            if (starting?.promise === promise) starting = null
        })
        starting = { generation: startedIn, promise }
        return promise
    }

    // For a user action, which never waits on `startWhen`.
    const ensureClient = (): Promise<WalletKitClient> =>
        projectId.length === 0
            ? Promise.resolve(requireClient())
            : startClient()

    // What the registry's reconcile would have done at boot, had `restore()`
    // not answered from the store while the start was pending.
    const reconcileStored = async (): Promise<void> => {
        // Read first: `restore` can wait on the relay, and a session approved
        // meanwhile is stored but missing from what it reports.
        const stored = await storedById()
        const live = await restore()
        const liveIds = new Set(live.map(connection => connection.id))
        for (const id of stored.keys()) {
            if (!liveIds.has(id)) await store().remove(id)
        }
        for (const { id } of live) {
            // Built from the row and session as they are now: `restore` read
            // them before its waits, and a disconnect, an account change or a
            // chain switch may have landed since.
            const current = await store().get(id)
            const session = client?.getActiveSessions()[
                id
            ] as Optional<WalletKitSession>
            if (
                !session ||
                readRevokedTopics().has(id) ||
                (!current && stored.has(id)) ||
                [...accountChanges].some(change => change.id === id)
            ) {
                continue
            }
            const connection = toConnection(
                session,
                current && isWalletConnectV2Connection(current)
                    ? current
                    : null,
            )
            if (connection) await store().upsert(connection)
        }
    }

    const startStoredSessions = async (startedIn: number): Promise<void> => {
        await startWhen?.()
        if (startedIn !== generation) return
        // Without active sessions or pending revocations, wait for pairing.
        const hasSessions =
            (await storedById()).size > 0 || readRevokedTopics().size > 0
        if (startedIn !== generation) return
        if (hasSessions) await startClient()
        if (startedIn !== generation) return
        isBootStartPending = false
        if (hasSessions) await reconcileStored()
    }

    const startAtBoot = (startedIn: number): void => {
        void startStoredSessions(startedIn).catch((error: unknown) => {
            logger.error('[WC v2] starting the client failed', { error })
            if (startedIn !== generation || client) return
            const stopRetry = startReconnectSweep(() => {
                stopRetry()
                startAtBoot(startedIn)
            })
            unbinders.push(stopRetry)
        })
    }

    const emitChainChanged = async (
        topic: string,
        chain: WalletConnectV2Chain,
        networkId: NetworkId,
    ): Promise<void> => {
        const walletKit = client
        if (!walletKit || !chain.v2.sessionEvents) return
        const namespace = walletKit.getActiveSessions()[topic]?.namespaces[
            chain.support.namespace
        ] as Optional<WalletKitSession['namespaces'][string]>
        const caip2 = chain.support.caip2ChainIdFor(networkId)
        const data = chain.v2.sessionEvents.chainChangedData(networkId)
        if (
            !namespace ||
            caip2 === null ||
            data === null ||
            !(namespace.events ?? []).includes('chainChanged') ||
            // Never granted: the dApp's own switch request is what asks the
            // user to add it.
            !namespace.chains?.includes(caip2)
        ) {
            return
        }
        await walletKit.emitSessionEvent({
            topic,
            event: { name: 'chainChanged', data },
            chainId: caip2,
        })
    }

    // A dApp starts on the first chain it named; tell it the selected one when
    // that isn't it, once per namespace, since chains sharing one would each
    // move it.
    const announcementsFor = (
        chains: readonly WalletConnectV2Chain[],
        proposal: WalletKitSessionProposal['params'],
        session: WalletKitSession,
    ): { chain: WalletConnectV2Chain; networkId: NetworkId }[] =>
        dedupe(chains.map(({ support }) => support.namespace)).flatMap(
            namespace => {
                const inNamespace = chains.filter(
                    ({ support }) => support.namespace === namespace,
                )
                const { support } = inNamespace[0]
                const held = session.namespaces[namespace]?.chains ?? []
                // The dApp's first chain may be one the session was not
                // granted, an unselected network, and it still starts there.
                const named = dedupe([
                    ...requestedChains(support, proposal.requiredNamespaces),
                    ...requestedChains(support, proposal.optionalNamespaces),
                ]).filter(caip2 => chainServing(inNamespace, caip2) !== null)
                const selectedOn = (caip2: string) => {
                    const chain = chainServing(inNamespace, caip2)
                    if (!chain) return null
                    const networkId = getNetworkId(chain.chainId)
                    return chain.support.caip2ChainIdFor(networkId) === caip2
                        ? { chain, networkId }
                        : null
                }
                if (named.length === 0 || selectedOn(named[0])) return []
                for (const caip2 of named.filter(id => held.includes(id))) {
                    const target = selectedOn(caip2)
                    if (target) return [target]
                }
                return []
            },
        )

    // Best effort: the switch's answer must not depend on the dApp taking the event.
    const announceChain = (
        topic: string,
        chain: WalletConnectV2Chain,
        networkId: NetworkId,
    ): void => {
        void emitChainChanged(topic, chain, networkId).catch(
            (error: unknown) => {
                logger.warn('[WC v2] announcing a switched chain failed', {
                    connectionId: topic,
                    error,
                })
            },
        )
    }

    /**
     * Pushes a session event, only for a chain declaring `sessionEvents`, only
     * on a session holding its namespace, and only an event that namespace
     * lists: `emitSessionEvent` rejects any other.
     */
    const notify = async (
        id: ConnectionId,
        notice: WalletNotice,
    ): Promise<void> => {
        // A WalletConnect session's accounts are not withdrawn by the app lock.
        if (notice.type === 'lock-changed') return
        const walletKit = client
        const current = kit.currentContext()
        const chain = v2ChainFor(walletNoticeChainId(notice))
        if (!walletKit || !current || !chain?.v2.sessionEvents) return
        const stored = await current.store.get(id)
        if (!stored || !isWalletConnectV2Connection(stored)) return
        const namespace = walletKit.getActiveSessions()[id]?.namespaces[
            chain.support.namespace
        ] as Optional<WalletKitSession['namespaces'][string]>
        if (!namespace) return
        const events = namespace.events ?? []

        if (notice.type === 'network-changed') {
            await emitChainChanged(id, chain, notice.scope.networkId)
            return
        }

        if (!events.includes('accountsChanged')) return
        const held = addressesOnChain(chain.chainId, stored.accounts)
        const changed = addressesOnChain(chain.chainId, notice.changed)
        if (!held.some(address => changed.includes(address))) return
        const walletHolds = addressesOnChain(chain.chainId, notice.accounts)
        const active = chain.support.caip2ChainIdFor(
            getNetworkId(chain.chainId),
        )
        // Only a chain id this chain owns: chains sharing the namespace each
        // notify, and one that owns none of the session's would repeat the
        // event another chain already sent.
        const owned = (namespace.chains ?? []).filter(
            caip2 => chain.support.networkForCaip2ChainId(caip2) !== null,
        )
        const emitOn =
            active !== null && owned.includes(active) ? active : owned[0]
        if (emitOn === undefined) return
        await walletKit.emitSessionEvent({
            topic: id,
            event: {
                name: 'accountsChanged',
                data: held.filter(address => walletHolds.includes(address)),
            },
            chainId: emitOn,
        })
    }

    // Raised for the account being replaced. The subscriber holding each one
    // declines it unless the user already approved it, so a send already
    // signing is not answered 4001 while it broadcasts.
    const withdrawPendingRequests = (
        topic: string,
        namespace: string,
    ): void => {
        const context = requireContext()
        for (const [requestId, pending] of pendingRequests) {
            if (pending.topic !== topic || pending.namespace !== namespace) {
                continue
            }
            context.onRequestWithdrawn(topic, String(requestId))
        }
    }

    const changeAccount = async (
        id: ConnectionId,
        chainId: ChainId,
        address: string,
    ): Promise<void> => {
        const chain = v2ChainFor(chainId)
        if (!chain) {
            throw new ConnectionsError(
                'unsupported-chain',
                `WalletConnect v2 does not serve ${chainId}`,
            )
        }
        const [normalized] = addressesOnChain(chainId, [address])
        const walletKit = requireClient()
        const session = walletKit.getActiveSessions()[
            id
        ] as Optional<WalletKitSession>
        const namespace = session?.namespaces[
            chain.support.namespace
        ] as Optional<WalletKitSession['namespaces'][string]>
        const stored = await store().get(id)
        if (
            !session ||
            !namespace ||
            !stored ||
            !isWalletConnectV2Connection(stored)
        ) {
            throw new WalletConnectInvalidSessionError('No session found')
        }
        const servedChainsOf = (caip2Ids: readonly string[]): ChainId[] => [
            ...new Set(
                caip2Ids.flatMap((caip2): ChainId[] => {
                    const served = v2ChainForCaip2(caip2)
                    return served ? [served.chainId] : []
                }),
            ),
        ]
        const namespaceChains = servedChainsOf(namespace.chains ?? [])
        // Like the connect sheet: the chain the switch names and the dApp's
        // required chains gate it. Optional ones don't, since dApps such as
        // Uniswap list networks few accounts have all of.
        const gatingChains = [
            chainId,
            ...servedChainsOf(
                requestedChains(
                    chain.support,
                    (session?.requiredNamespaces ?? {}) as ProposalNamespaces,
                ),
            ).filter(required => namespaceChains.includes(required)),
        ]
        if (
            normalized === undefined ||
            !canSignWith ||
            !namespaceChains.includes(chainId) ||
            !gatingChains.every(gating => canSignWith(gating, normalized))
        ) {
            throw new ConnectionsError(
                'unauthorized-account',
                'The wallet cannot sign for that account on this session',
            )
        }
        const held = addressesOnChain(chainId, stored.accounts)
        if (held.length === 1 && held[0] === normalized) return

        // Optional networks the new account lacks leave the session, so no
        // account is announced on a network it cannot sign for.
        const isSignable = (caip2: string): boolean => {
            const served = v2ChainForCaip2(caip2)
            return served !== null && canSignWith(served.chainId, normalized)
        }

        // Store first, then reject: a request read before the store write
        // would be raised for the account being replaced.
        const latest = await store().get(id)
        const current =
            latest && isWalletConnectV2Connection(latest) ? latest : stored
        const dropped = current.metadata.chains.filter(
            caip2 =>
                caip2.startsWith(`${chain.support.namespace}:`) &&
                !isSignable(caip2),
        )
        await store().upsert({
            ...current,
            accounts: [
                ...current.accounts.filter(
                    existing =>
                        addressesOnChain(chainId, [existing]).length === 0,
                ),
                normalized,
            ],
            accountsGrantedAt: withAccountsGranted(
                current.accountsGrantedAt,
                [normalized],
                Date.now(),
            ),
            metadata: {
                ...current.metadata,
                chains: current.metadata.chains.filter(
                    caip2 => !dropped.includes(caip2),
                ),
            },
        })
        withdrawPendingRequests(id, chain.support.namespace)
        let updated = namespace
        try {
            // Re-read after the store awaits: a chain switch landing meanwhile
            // changed the namespaces, and the copy read above would undo it.
            const live = walletKit.getActiveSessions()[
                id
            ] as Optional<WalletKitSession>
            const liveNamespace = live?.namespaces[
                chain.support.namespace
            ] as Optional<WalletKitSession['namespaces'][string]>
            if (!live || !liveNamespace) {
                throw new WalletConnectInvalidSessionError('No session found')
            }
            updated = liveNamespace
            const kept = (liveNamespace.chains ?? []).filter(isSignable)
            await updateSessionNamespace(live, chain.support.namespace, {
                ...liveNamespace,
                chains: kept,
                accounts: kept.map(caip2 => toCaip10Account(caip2, normalized)),
            })
        } catch (error) {
            // The dApp still holds the old account; the record must say so.
            // Re-read: a disconnect may have removed it meanwhile, and only
            // the accounts this switch wrote are put back.
            const now = await store().get(id)
            if (now && isWalletConnectV2Connection(now)) {
                await store().upsert({
                    ...now,
                    accounts: [
                        ...now.accounts.filter(
                            existing =>
                                addressesOnChain(chainId, [existing]).length ===
                                0,
                        ),
                        ...addressesOnChain(chainId, current.accounts),
                    ],
                    metadata: {
                        ...now.metadata,
                        chains: dedupe([...now.metadata.chains, ...dropped]),
                    },
                })
            }
            throw error
        }

        if (!(updated.events ?? []).includes('accountsChanged')) return
        const active = chain.support.caip2ChainIdFor(getNetworkId(chainId))
        const owned = (updated.chains ?? []).filter(
            caip2 => chain.support.networkForCaip2ChainId(caip2) !== null,
        )
        const emitOn =
            active !== null && owned.includes(active) ? active : owned[0]
        if (emitOn === undefined) return
        // Best effort, like a chain switch: the session already holds the
        // new account, and a dApp that misses this reads it on its next call.
        await walletKit
            .emitSessionEvent({
                topic: id,
                event: { name: 'accountsChanged', data: [normalized] },
                chainId: emitOn,
            })
            .catch((error: unknown) => {
                logger.warn('[WC v2] announcing a changed account failed', {
                    connectionId: id,
                    error,
                })
            })
    }

    // The record goes whatever the relay says, and before the relay wait: a
    // kill during it must leave no row for boot restore or a queued request.
    const disconnect = async (id: ConnectionId): Promise<void> => {
        markRevoked(id)
        try {
            await store().remove(id)
        } finally {
            await endRevokedSession(id)
        }
    }

    return {
        kind: WALLET_CONNECT_V2_KIND,

        changeAccount: async (id, chainId, address) => {
            const change = { id }
            accountChanges.add(change)
            try {
                await changeAccount(id, chainId, address)
            } finally {
                accountChanges.delete(change)
            }
        },

        canHandleUri: isV2PairingUri,

        describeUri: describeV2PairingUri,

        pair: async (uri, opts) => {
            if (!isV2PairingUri(uri)) {
                // No URI in the payload, redacted or not: `symKey=` survives
                // any redaction that keeps the value recognisable.
                logger.warn('[WC v2] refused a URI this handler cannot pair')
                throw new WalletConnectError(
                    'Not a WalletConnect v2 pairing URI',
                )
            }
            // The topic comes from the pairing WalletKit built, not from the
            // URI: they agree, but only one of them is what the relay
            // subscribed to.
            const walletKit = await ensureClient()
            const topic = await pairTopic(walletKit, uri)
            abandonedPairings.delete(topic)
            pairingsWithKnownOrigin.add(topic)
            // Cleared, not left: a re-pairing of the same topic from another
            // entry point would otherwise inherit the first one's origin.
            pendingOrigins.remember(topic, opts?.origin)
            return topic
        },

        abandonPairing: pairingId => {
            // Tombstoned before the delete: the caller has moved on, and a
            // relay that will not take it still leaves the tombstone.
            abandonedPairings.add(pairingId)
            releasePairing(pairingId)
        },

        initialize: async next => {
            // The registry serialises initialize behind teardown, so a second
            // one without a teardown between is a caller bug — but leaving the
            // old client alive would double every inbound frame silently.
            if (client) {
                logger.warn('[WC v2] initialize replaced a live client')
                await releaseClient()
            }
            kit.attach(next)
            if (projectId.length === 0) {
                // Logged, not thrown or reported: v2 being unconfigured is a
                // build fact, not a failure of this boot, and every other
                // handler must still come up. The user hears about it from
                // `pair()` when they scan a v2 URI, not as a toast on every
                // launch. `restore()` then reports no connections, so stale
                // v2 rows are pruned.
                logger.warn(
                    '[WC v2] unavailable: no Reown project id is configured',
                )
                return
            }
            if (!startWhen) {
                await startClient()
                return
            }
            isBootStartPending = true
            startAtBoot(generation)
        },

        teardown: async () => {
            generation += 1
            isBootStartPending = false
            kit.detach()
            pendingProposals.clear()
            pendingRequests.clear()
            abandonedPairings.clear()
            pairingsWithKnownOrigin.clear()
            await releaseClient()
        },

        disconnect,

        disconnectAll: async () => {
            const own = (await store().list()).filter(
                isWalletConnectV2Connection,
            )
            // allSettled: one unreachable peer must not abort the sweep.
            await Promise.allSettled(own.map(({ id }) => disconnect(id)))
        },

        restore,

        // Narrowed first: a malformed own-kind record must not throw here.
        matchesChainScope: (connection, scope) => {
            if (!isWalletConnectV2Connection(connection)) return false
            const chainId =
                walletConnectSupportFor(scope)?.caip2ChainIdFor(
                    scope.networkId,
                ) ?? null
            return (
                chainId !== null && connection.metadata.chains.includes(chainId)
            )
        },

        notify,

        methodsFor: connection =>
            isWalletConnectV2Connection(connection)
                ? connection.metadata.methods
                : [],
    }
}
