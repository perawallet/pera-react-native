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

import { vi, type Mock } from 'vitest'
import { walletConnectSupportFor } from '../../shared/chainSupport'
import type {
    WalletKitClient,
    WalletKitEvent,
    WalletKitEventArguments,
    WalletKitSession,
    WalletKitSessionProposal,
    WalletKitVerifyContext,
} from '../client'

/**
 * A WalletKit stand-in typed against {@link WalletKitClient}, so the fake is
 * checked against the real surface rather than a hand-written echo of it.
 * Shared by the v2 handler spec and the handler-contract run, which drives it
 * as the contract suite's peer.
 */

/**
 * The SESSION topic. Deliberately not {@link PAIRING_TOPIC}: on v2 the two are
 * different strings, and a fixture reusing one for both would pass a handler
 * that keyed its records by the pairing.
 */
export const TOPIC = 'a'.repeat(64)
export const OTHER_TOPIC = 'b'.repeat(64)
export const PAIRING_TOPIC = 'c'.repeat(64)
export const SYM_KEY = 'd'.repeat(64)
export const ADDRESS =
    'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY5HFKQ'
export const OTHER_ADDRESS =
    'AEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEA5RCDXMI'
// The real registered adapter's own ids (registerDappRequestAdapter.ts, run
// as this package's vitest setup), so a genesis-hash or CAIP-2 typo on either
// side of the adapter boundary fails a real test rather than passing against
// a second, independently-recomputed copy.
//
// Resolved lazily rather than at module load: a consumer outside this
// package (apps/mobile's `walletkit-stub.ts`, aliased in for `@reown/walletkit`)
// can import this file before its OWN chain-registration bootstrap has run
// (mobile defers it to a `beforeAll`, deliberately, so chain packages load
// after a test file's `vi.unmock` calls take effect). `ensureChainIds` is
// called by every function below that needs a value, always from inside a
// test body — by which point any consumer's setup has long finished — and
// mutates these `let` exports; ESM bindings are live, so already-imported
// references see the resolved value too.
export let MAINNET_CHAIN_ID = ''
export let TESTNET_CHAIN_ID = ''
let chainIdsResolved = false

/**
 * Exported so a spec that deliberately drives the handler with no adapter
 * registered (e.g. `handler.unregistered.spec.ts`) can resolve these ids
 * once, up front, while the real adapter is still in place, before its own
 * `beforeEach` clears the registry — the fixtures need a realistic chain id
 * regardless of what the handler itself can currently look up.
 */
export const ensureChainIds = (): void => {
    if (chainIdsResolved) return
    const support = walletConnectSupportFor({
        chainId: 'algorand',
        networkId: 'mainnet',
    })
    if (!support) {
        throw new Error(
            'fakeWalletKit.ts requires a chain adapter registered before the test body runs (registerDappRequestAdapter.ts, or the consuming app’s own bootstrap)',
        )
    }
    MAINNET_CHAIN_ID = support.caip2ChainIdFor('mainnet') ?? ''
    TESTNET_CHAIN_ID = support.caip2ChainIdFor('testnet') ?? ''
    chainIdsResolved = true
}
export const PROPOSAL_ID = 1701
export const REQUEST_ID = 4242

// An ARC-0001 group with a `msig` slot, which the resolver answers 4200 for
// and nothing on the way there may strip.
export const TXN_GROUP = [
    { txn: 'AAEC' },
    {
        txn: 'AAED',
        msig: { version: 1, threshold: 2, addrs: [ADDRESS, OTHER_ADDRESS] },
    },
]
// ARC-0025 puts the group in the first positional slot.
export const SIGN_TXN_PARAMS = [TXN_GROUP]

export const V2_URI = `wc:${PAIRING_TOPIC}@2?relay-protocol=irn&symKey=${SYM_KEY}`
export const V1_URI = `wc:${'e'.repeat(36)}@1?bridge=https%3A%2F%2Fbridge.example&key=${'f'.repeat(64)}`

export const flush = (): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, 0))

type EventListeners = {
    [E in WalletKitEvent]: Set<(args: WalletKitEventArguments[E]) => void>
}

export type FakeWalletKit = WalletKitClient & {
    emit<E extends WalletKitEvent>(
        event: E,
        args: WalletKitEventArguments[E],
    ): void
    /** Every event carrying at least one listener, so an extra bind fails too. */
    boundEvents(): WalletKitEvent[]
    transportClose: Mock<() => Promise<void>>
    heartbeatStop: Mock<() => void>
    restartTransport: Mock<() => Promise<void>>
    setRelayConnected(isConnected: boolean): void
    pair: Mock<WalletKitClient['core']['pairing']['pair']>
    pairingDisconnect: Mock<WalletKitClient['core']['pairing']['disconnect']>
    approveSession: Mock<WalletKitClient['approveSession']>
    rejectSession: Mock<WalletKitClient['rejectSession']>
    disconnectSession: Mock<WalletKitClient['disconnectSession']>
    respondSessionRequest: Mock<WalletKitClient['respondSessionRequest']>
    updateSession: Mock<WalletKitClient['updateSession']>
    emitSessionEvent: Mock<WalletKitClient['emitSessionEvent']>
    /** Core's own expirer event, whose target is `topic:…` or `id:…`. */
    emitExpired(target: string): void
    expirerListenerCount(): number
}

export const makeSession = (
    overrides: Partial<WalletKitSession> = {},
): WalletKitSession => {
    ensureChainIds()
    return {
        topic: TOPIC,
        pairingTopic: PAIRING_TOPIC,
        relay: { protocol: 'irn' },
        expiry: 1_800_000_000,
        acknowledged: true,
        controller: 'controller-public-key',
        namespaces: {
            algorand: {
                chains: [MAINNET_CHAIN_ID],
                accounts: [`${MAINNET_CHAIN_ID}:${ADDRESS}`],
                methods: ['algo_signTxn'],
                events: [],
            },
        },
        requiredNamespaces: {},
        optionalNamespaces: {},
        self: {
            publicKey: 'self-public-key',
            metadata: {
                name: 'Pera Wallet',
                description: '',
                url: 'https://perawallet.app',
                icons: [],
            },
        },
        peer: {
            publicKey: 'peer-public-key',
            metadata: {
                name: 'Test dApp',
                description: 'A dApp',
                url: 'https://dapp.example',
                icons: ['https://dapp.example/icon.png'],
            },
        },
        ...overrides,
    }
}

export const createFakeWalletKit = (
    initial: Record<string, WalletKitSession> = {},
): FakeWalletKit => {
    const listeners: EventListeners = {
        session_proposal: new Set(),
        session_request: new Set(),
        session_delete: new Set(),
        proposal_expire: new Set(),
        session_request_expire: new Set(),
        session_authenticate: new Set(),
    }
    const sessions = { ...initial }
    const activePairings = new Set(
        Object.values(sessions).map(({ pairingTopic }) => pairingTopic),
    )
    const transportClose = vi.fn<() => Promise<void>>(async () => {})
    const heartbeatStop = vi.fn<() => void>()
    let relayConnected = true
    const restartTransport = vi.fn<() => Promise<void>>(async () => {})
    const pair = vi.fn<WalletKitClient['core']['pairing']['pair']>(
        async () => ({
            topic: PAIRING_TOPIC,
        }),
    )
    const pairingDisconnect = vi.fn<
        WalletKitClient['core']['pairing']['disconnect']
    >(async ({ topic }) => {
        activePairings.delete(topic)
    })
    // Settles the session the way the relay would, so restore() and the store
    // see what the dApp does. The topic is the session's, never the pairing's.
    const approveSession = vi.fn<WalletKitClient['approveSession']>(
        async ({ namespaces }) => {
            const session = makeSession({ namespaces })
            sessions[session.topic] = session
            activePairings.add(session.pairingTopic)
            return session
        },
    )
    const rejectSession = vi.fn<WalletKitClient['rejectSession']>(
        async () => {},
    )
    const disconnectSession = vi.fn<WalletKitClient['disconnectSession']>(
        async ({ topic }) => {
            delete sessions[topic]
        },
    )
    const respondSessionRequest = vi.fn<
        WalletKitClient['respondSessionRequest']
    >(async () => {})
    // Writes the namespaces the way the relay does once it accepts them.
    const updateSession = vi.fn<WalletKitClient['updateSession']>(
        async ({ topic, namespaces }) => {
            sessions[topic] = { ...sessions[topic], namespaces }
            return { acknowledged: async () => {} }
        },
    )
    const emitSessionEvent = vi.fn<WalletKitClient['emitSessionEvent']>(
        async () => {},
    )
    const expirerListeners = new Set<(payload: { target: string }) => void>()

    return {
        on: (event, listener) => listeners[event].add(listener),
        off: (event, listener) => listeners[event].delete(listener),
        getActiveSessions: () => sessions,
        approveSession,
        rejectSession,
        disconnectSession,
        respondSessionRequest,
        updateSession,
        emitSessionEvent,
        core: {
            pairing: {
                pair,
                disconnect: pairingDisconnect,
                getPairings: () =>
                    [...activePairings].map(topic => ({ topic, active: true })),
            },
            relayer: {
                get connected() {
                    return relayConnected
                },
                transportClose,
                restartTransport,
            },
            heartbeat: { stop: heartbeatStop },
            expirer: {
                on: (_event, listener) => expirerListeners.add(listener),
                off: (_event, listener) => expirerListeners.delete(listener),
            },
        },
        emit: (event, args) => {
            for (const listener of listeners[event]) listener(args)
        },
        emitExpired: target => {
            for (const listener of expirerListeners) listener({ target })
        },
        expirerListenerCount: () => expirerListeners.size,
        boundEvents: () =>
            Object.keys(listeners)
                .filter(
                    (event): event is WalletKitEvent =>
                        listeners[event as WalletKitEvent].size > 0,
                )
                .sort(),
        transportClose,
        heartbeatStop,
        restartTransport,
        setRelayConnected: isConnected => {
            relayConnected = isConnected
        },
        pair,
        pairingDisconnect,
    }
}

export const makeVerifyContext = (
    verified: Partial<WalletKitVerifyContext['verified']> = {},
): WalletKitVerifyContext => ({
    verified: {
        verifyUrl: '',
        validation: 'UNKNOWN',
        origin: 'https://dapp.example',
        ...verified,
    },
})

export const makeProposal = (
    overrides: Partial<WalletKitSessionProposal['params']> = {},
    verified?: Partial<WalletKitVerifyContext['verified']>,
): WalletKitSessionProposal => {
    ensureChainIds()
    return {
        id: PROPOSAL_ID,
        params: {
            id: PROPOSAL_ID,
            // Seconds, as WalletKit reports it.
            expiryTimestamp: 1_800_000_000,
            relays: [{ protocol: 'irn' }],
            proposer: {
                publicKey: 'peer-public-key',
                metadata: makeSession().peer.metadata,
            },
            requiredNamespaces: {
                algorand: {
                    chains: [MAINNET_CHAIN_ID],
                    methods: ['algo_signTxn'],
                    events: [],
                },
            },
            optionalNamespaces: {},
            pairingTopic: PAIRING_TOPIC,
            ...overrides,
        },
        verifyContext: makeVerifyContext(verified),
    }
}

export type RequestOverrides = {
    id?: number
    topic?: string
    method?: string
    params?: unknown
    chainId?: string
    verified?: Partial<WalletKitVerifyContext['verified']>
}

export const makeRequest = (
    overrides: RequestOverrides = {},
): WalletKitEventArguments['session_request'] => {
    ensureChainIds()
    return {
        id: overrides.id ?? REQUEST_ID,
        topic: overrides.topic ?? TOPIC,
        params: {
            request: {
                method: overrides.method ?? 'algo_signTxn',
                params: overrides.params ?? SIGN_TXN_PARAMS,
            },
            chainId: overrides.chainId ?? MAINNET_CHAIN_ID,
        },
        verifyContext: makeVerifyContext(overrides.verified),
    }
}
