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

import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import {
    memoryStore,
    runHandlerContractTests,
} from '@perawallet/wallet-core-connections/testing'
import type {
    Connection,
    ConnectionId,
    ConnectionOrigin,
} from '@perawallet/wallet-extension-connections'
import {
    createConnectionRegistry,
    type ConnectionErrorScope,
    type ConnectionHandlerContext,
    type ConnectionProposal,
    type InboundMessage,
    type RawInboundMessage,
} from '@perawallet/wallet-core-connections'
import { DappRequestRejectedError } from '@perawallet/wallet-core-connections/dappRequest'
import { ONE_DAY } from '@perawallet/wallet-core-config'
import { logger } from '@perawallet/wallet-core-shared'
import {
    createStorageAnsweredRequests,
    type WalletConnectV1AnsweredRequests,
} from '../answeredRequests'
import { createWalletConnectV1Handler } from '../handler'
import type {
    WalletConnectV1Connection,
    WalletConnectV1Handler,
} from '../connection'
import type { WalletConnectV1SessionKeyStore } from '../secrets'
import {
    createConnectorRegistry,
    type WalletConnectConnectorRegistry,
} from '../../connection/connectorRegistry'
import { dappRequestAdapterFor } from '../../shared/chainSupport'
import {
    IDLE_END_TIMEOUT_MS,
    IDLE_SESSION_TIMEOUT_MS,
} from '../../shared/idleSession'
import {
    WalletConnectDeclinedRequestError,
    WalletConnectInvalidSessionError,
    WalletConnectSessionRequestExpiredError,
} from '../../shared/errors'
import { toPeer } from '../../shared/peer'

// Spied, not replaced: the point is proving the handler reaches the one
// shared implementation rather than carrying its own.
vi.mock('../../shared/peer', { spy: true })
// Spied so a test can read the connectors of the handler it built last; the
// registry is that handler's private state.
vi.mock('../../connection/connectorRegistry', { spy: true })

const lastRegistry = (): WalletConnectConnectorRegistry => {
    const registry = vi.mocked(createConnectorRegistry).mock.results.at(-1)
    if (!registry) throw new Error('no handler was constructed')
    return registry.value as WalletConnectConnectorRegistry
}

const getConnector = (clientId: string) => lastRegistry().get(clientId)

// Backs the kms mock; only the default-store test reaches it.
const secrets = vi.hoisted(() => new Map<string, Uint8Array>())

// The injected store every other test uses, so a test can seed or read a key.
const keys = new Map<string, string>()
const sessionKeys: WalletConnectV1SessionKeyStore = {
    commit: vi.fn(async (clientId: string, key: string) => {
        if (!keys.has(clientId)) keys.set(clientId, key)
        return `wc1-session-key:${clientId}`
    }),
    has: clientId => keys.has(clientId),
    read: vi.fn(async (clientId: string) => keys.get(clientId) ?? null),
    remove: async clientId => void keys.delete(clientId),
}

vi.mock('@perawallet/wallet-core-kms', () => ({
    commitSecret: vi.fn(
        async ({ id, bytes }: { id: string; bytes: Uint8Array }) => {
            secrets.set(id, new Uint8Array(bytes))
        },
    ),
    hasSecret: vi.fn((id: string) => secrets.has(id)),
    withSecret: vi.fn(
        async (id: string, handler: (bytes: Uint8Array) => unknown) => {
            const stored = secrets.get(id)
            return stored ? handler(stored) : null
        },
    ),
    removeSecret: vi.fn(async (id: string) => void secrets.delete(id)),
    // `./secrets` zeroes its own encoded buffer after committing.
    zeroBytes: vi.fn((bytes: Uint8Array) => bytes.fill(0)),
}))

// Same stand-in as validation/__tests__/inboundRequestGate.spec.ts and
// connection/__tests__/connectorRegistry.spec.ts: the signing barrel drags in
// RN-only deps (react-native-mmkv) that don't resolve under jsdom, and the
// handler reaches it through `../shared/schema`. Real limits, so the gate
// assertions still mean something.
vi.mock('@perawallet/wallet-core-signing', () => ({
    MAX_DATA_SIGN_REQUESTS: 1000,
    MAX_TRANSACTION_SIGN_REQUESTS: 1000,
}))

// This spec's import graph reaches the platform provider, whose native
// adapters don't resolve under jsdom.
// `initialize` starts the foreground reconnect sweep, which subscribes to the
// provider's app lifecycle.
const appLifecycle = vi.hoisted(() => ({
    getCurrentState: () => 'active',
    addChangeListener: vi.fn(() => vi.fn()),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
        appLifecycle,
        deviceInfo: { getDevicePlatform: () => 'android' },
    }),
}))

/**
 * A stand-in for the v1 client. Real one opens a bridge WebSocket in its
 * constructor, so the behavioural tests drive it through `emit` instead —
 * `createWalletConnectConnector`, the connector registry, the readiness check
 * and the handler's own wiring all stay real.
 */
const wc = vi.hoisted(() => {
    type WcListener = (error: Error | null, payload: unknown) => void

    class FakeConnector {
        static instances: FakeConnector[] = []
        static killSessionFails = false
        static killSessionHangs = false

        readonly version = 1
        clientId = 'client-1'
        bridge = 'https://b.example'
        key = 'a-session-key'
        connected = false
        peerId = 'peer-1'
        peerMeta: unknown = null
        handshakeId = 0
        handshakeTopic = 'handshake-topic'
        accounts: string[] = []
        chainId = 0
        // The registry's only real socket-state signal (`_transport.connected`).
        _transport = { connected: true }

        readonly listeners = new Map<string, WcListener>()
        approveSession = vi.fn()
        updateSession = vi.fn()
        // Mirrors the SDK: throws on a connected session, fires 'disconnect'
        // synchronously, and never closes the transport.
        rejectSession = vi.fn((_options?: { message?: string }) => {
            if (this.connected) throw new Error('Session currently connected')
            this.emit('disconnect', null, {
                params: [{ message: 'Session Rejected' }],
            })
        })
        approveRequest = vi.fn()
        rejectRequest = vi.fn()
        killSession = vi.fn(async () => {
            if (FakeConnector.killSessionFails) {
                throw new Error('peer unreachable')
            }
            if (FakeConnector.killSessionHangs) await new Promise(() => {})
        })
        transportClose = vi.fn()

        readonly options: {
            uri?: string
            session?: { clientId?: string; bridge?: string }
        }

        constructor(options: {
            uri?: string
            session?: { clientId?: string; bridge?: string }
        }) {
            // The real v1 client throws synchronously on a malformed bridge.
            if (options.session?.bridge === 'not-a-bridge') {
                throw new Error('Missing or invalid bridge url')
            }
            this.options = options
            if (options.session?.clientId) {
                this.clientId = options.session.clientId
            }
            // The real client copies `connected` off the restored session, and
            // `restore.ts` always builds it connected.
            if (options.session) this.connected = true
            FakeConnector.instances.push(this)
        }

        get session() {
            return {
                connected: this.connected,
                accounts: this.accounts,
                chainId: this.chainId,
                bridge: this.bridge,
                key: this.key,
                clientId: this.clientId,
                clientMeta: null,
                peerId: this.peerId,
                peerMeta: this.peerMeta,
                handshakeId: this.handshakeId,
                handshakeTopic: this.handshakeTopic,
            }
        }

        on(event: string, callback: WcListener): void {
            this.listeners.set(event, callback)
        }

        off(event: string): void {
            this.listeners.delete(event)
        }

        emit(event: string, error: Error | null, payload: unknown): void {
            this.listeners.get(event)?.(error, payload)
        }
    }

    return { FakeConnector }
})

vi.mock('@perawallet/walletconnect', () => ({ default: wc.FakeConnector }))

const V1_URI =
    'wc:8a5e5bdc-a0e4-4702-ba63-8f1a5655744f@1?bridge=https%3A%2F%2Fb.example&key=41791102999c339c844880b23950704cc43aa840f3739e365323cda4dfa89e7a'

// `getNetworkId` is a required constructor argument (no store-reading
// default — see handler.ts), so every call site in this file supplies one.
const testGetNetworkId = () => 'mainnet' as const

const algorandScope = (networkId: string) =>
    ({ chainId: 'algorand', networkId }) as const

const SIGN_TXN_FRAME = { id: 7, params: [[{ txn: 'dHhu' }]] }

/** For the contract suite, whose `propose` takes an optional pairing id. */
const requireConnectorFor = (clientId?: string) => {
    if (clientId === undefined) {
        throw new Error('the v1 handler always pairs before it proposes')
    }
    return connectorFor(clientId)
}

const connectorFor = (clientId: string) => {
    const connector = wc.FakeConnector.instances.find(
        instance => instance.clientId === clientId,
    )
    if (!connector) throw new Error(`no connector for ${clientId}`)
    return connector
}

describe('walletconnect v1 handler contract', () => {
    beforeEach(() => {
        keys.clear()
        wc.FakeConnector.instances.length = 0
    })

    runHandlerContractTests(
        'walletconnect-v1',
        () =>
            createWalletConnectV1Handler({
                chainId: 'algorand',
                getNetworkId: testGetNetworkId,
                sessionKeys,
            }),
        {
            uri: {
                valid: V1_URI,
                foreign: 'wc:topic@2?relay-protocol=irn&symKey=beef',
                secret: '41791102999c339c844880b23950704cc43aa840f3739e365323cda4dfa89e7a',
            },
            peer: {
                // v1 always pairs first, so the suite always has an id to
                // hand back here; the optional parameter is for the kinds
                // that surface a proposal without one.
                propose: pairingId =>
                    requireConnectorFor(pairingId).emit(
                        'session_request',
                        null,
                        {
                            id: 42,
                            params: [
                                {
                                    peerMeta: { name: 'Contract dApp' },
                                    chainId: 4160,
                                    permissions: ['algo_signTxn'],
                                },
                            ],
                        },
                    ),
                request: connectionId => {
                    const connector = connectorFor(connectionId)
                    // The real client flips this inside approveSession, which
                    // is a spy here.
                    connector.connected = true
                    connector.emit('algo_signTxn', null, SIGN_TXN_FRAME)
                },
                // A dead socket with no peer to recreate against: revival
                // fails instead of waiting out the delivery timeout.
                setReachable: (connectionId, isReachable) => {
                    const connector = connectorFor(connectionId)
                    connector._transport.connected = isReachable
                    connector.peerId = isReachable ? 'peer-1' : ''
                },
            },
        },
    )
})

describe('walletconnect v1 handler specifics', () => {
    it('declines a v1 URI with no bridge — the v1 client throws on those', () => {
        expect(
            createWalletConnectV1Handler({
                chainId: 'algorand',
                getNetworkId: testGetNetworkId,
                sessionKeys,
            }).canHandleUri('wc:topic@1?key=beef'),
        ).toBe(false)
    })

    it('accepts only https/wss bridges — the client turns any other bridge into an attacker-chosen socket', () => {
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const uriWithBridge = (bridge: string): string =>
            `wc:topic@1?bridge=${encodeURIComponent(bridge)}&key=beef`

        expect(handler.canHandleUri(V1_URI)).toBe(true)
        expect(handler.canHandleUri(uriWithBridge('wss://b.example'))).toBe(
            true,
        )

        expect(handler.canHandleUri(uriWithBridge('http://b.example'))).toBe(
            false,
        )
        expect(handler.canHandleUri(uriWithBridge('ws://b.example'))).toBe(
            false,
        )
        // Loopback is a trustworthy origin (local dev bridges, the e2e
        // fixture), but a hostname merely CONTAINING a loopback name is not.
        expect(handler.canHandleUri(uriWithBridge('ws://127.0.0.1:8547'))).toBe(
            true,
        )
        expect(
            handler.canHandleUri(uriWithBridge('http://localhost:1234')),
        ).toBe(true)
        expect(handler.canHandleUri(uriWithBridge('ws://[::1]:8547'))).toBe(
            true,
        )
        expect(
            handler.canHandleUri(uriWithBridge('ws://localhost.evil.example')),
        ).toBe(false)
        expect(
            handler.canHandleUri(uriWithBridge('ws://127.0.0.1.evil.example')),
        ).toBe(false)
        expect(handler.canHandleUri(uriWithBridge('javascript:alert(1)'))).toBe(
            false,
        )
        // A scheme-relative or bare value must not slip through either.
        expect(handler.canHandleUri('wc:topic@1?bridge=b&key=beef')).toBe(false)
        // Malformed percent-encoding must decline, not throw.
        expect(handler.canHandleUri('wc:topic@1?bridge=%zz&key=beef')).toBe(
            false,
        )
    })

    it('reports the topic and bridge origin but never the key', () => {
        const described = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        }).describeUri(V1_URI)

        expect(described).toEqual({
            topic: '8a5e5bdc-a0e4-4702-ba63-8f1a5655744f',
            bridgeOrigin: 'https://b.example',
        })
    })

    it('treats the 4160 wildcard as matching every network', () => {
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const connection = {
            id: 'c1',
            kind: 'walletconnect-v1' as const,
            name: 'Peer',
            peer: { name: 'Peer' },
            accounts: [],
            secretRef: 'wc1-session-key:c1',
            status: 'active' as const,
            createdAt: 0,
            lastActiveAt: 0,
            metadata: {
                bridge: 'https://b.example',
                handshakeTopic: 't',
                peerId: 'p',
                chainId: 4160,
            },
        }

        expect(
            handler.matchesChainScope(connection, algorandScope('mainnet')),
        ).toBe(true)
        expect(
            handler.matchesChainScope(connection, algorandScope('testnet')),
        ).toBe(true)
    })

    it('binds a specific chainId to exactly one network', () => {
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const connection = {
            id: 'c1',
            kind: 'walletconnect-v1' as const,
            name: 'Peer',
            peer: { name: 'Peer' },
            accounts: [],
            secretRef: 'wc1-session-key:c1',
            status: 'active' as const,
            createdAt: 0,
            lastActiveAt: 0,
            metadata: {
                bridge: 'https://b.example',
                handshakeTopic: 't',
                peerId: 'p',
                chainId: 416_002,
            },
        }

        expect(
            handler.matchesChainScope(connection, algorandScope('testnet')),
        ).toBe(true)
        expect(
            handler.matchesChainScope(connection, algorandScope('mainnet')),
        ).toBe(false)
    })

    it('covers every Algorand network, not just mainnet and testnet', () => {
        // Algorand has four networks. A two-branch mainnet/testnet mapping
        // silently mislabels betanet and custom, which is why matchesChainScope
        // delegates to getExpectedChainId, which lists every network.
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const at = (chainId: number) => ({
            id: 'c1',
            kind: 'walletconnect-v1' as const,
            name: 'Peer',
            peer: { name: 'Peer' },
            accounts: [],
            secretRef: 'wc1-session-key:c1',
            status: 'active' as const,
            createdAt: 0,
            lastActiveAt: 0,
            metadata: {
                bridge: 'https://b.example',
                handshakeTopic: 't',
                peerId: 'p',
                chainId,
            },
        })

        expect(
            handler.matchesChainScope(at(416_003), algorandScope('betanet')),
        ).toBe(true)
        expect(
            handler.matchesChainScope(at(416_003), algorandScope('mainnet')),
        ).toBe(false)
        // `custom` (LocalNet/fnet) borrows TestNet's id — see expectedChainId.ts.
        expect(
            handler.matchesChainScope(at(416_002), algorandScope('custom')),
        ).toBe(true)
    })

    it('rejects a request whose chain id is missing rather than guessing', () => {
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const connection = {
            id: 'c1',
            kind: 'walletconnect-v1' as const,
            name: 'Peer',
            peer: { name: 'Peer' },
            accounts: [],
            secretRef: 'wc1-session-key:c1',
            status: 'active' as const,
            createdAt: 0,
            lastActiveAt: 0,
            metadata: {
                bridge: 'https://b.example',
                handshakeTopic: 't',
                peerId: 'p',
                chainId: undefined as unknown as number,
            },
        }

        expect(
            handler.matchesChainScope(connection, algorandScope('mainnet')),
        ).toBe(false)
    })
})

describe('walletconnect v1 handler behaviour', () => {
    const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0))

    const SEEDED: Connection = {
        id: 'c1',
        kind: 'walletconnect-v1',
        name: 'Tinyman',
        peer: { name: 'Tinyman', url: 'https://tinyman.org' },
        accounts: ['AAAA'],
        secretRef: 'wc1-session-key:c1',
        status: 'active',
        createdAt: 1,
        lastActiveAt: Date.now(),
        metadata: {
            bridge: 'https://b.example',
            handshakeTopic: 'handshake-topic',
            peerId: 'peer-1',
            chainId: 416_001,
            permissions: ['algo_getAccounts', 'algo_signTxn', 'algo_signData'],
            permissionsApproved: true,
        },
    }

    const handshake = (
        chainId: number,
        id = 42,
        permissions = ['algo_signTxn'],
    ) => ({
        id,
        params: [
            {
                peerMeta: {
                    name: 'Tinyman',
                    url: 'https://tinyman.org',
                    description: 'AMM',
                    icons: [],
                },
                chainId,
                permissions,
            },
        ],
    })

    const setup = async (
        seed: Connection[] = [],
        {
            answeredRequests,
            shouldRevokeForAccountRemoval,
        }: {
            answeredRequests?: WalletConnectV1AnsweredRequests
            shouldRevokeForAccountRemoval?: (connection: Connection) => boolean
        } = {},
    ) => {
        const store = memoryStore(seed)
        const onProposal = vi.fn<(proposal: ConnectionProposal) => void>()
        const onMessage = vi.fn<(message: RawInboundMessage) => void>()
        const onDisconnected = vi.fn<(id: ConnectionId) => void>()
        const onError =
            vi.fn<(error: Error, scope?: ConnectionErrorScope) => void>()
        const context: ConnectionHandlerContext = {
            store,
            onProposal,
            onMessage,
            onDisconnected,
            onRequestExpired: vi.fn(),
            onRequestWithdrawn: vi.fn(),
            onError,
        }
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
            answeredRequests,
            shouldRevokeForAccountRemoval,
        })
        await handler.initialize(context)
        return {
            handler,
            store,
            records: () => store.list(),
            onProposal,
            onMessage,
            onDisconnected,
            onError,
        }
    }

    /** `setup`, then the restore the registry would run next. */
    const setupRestored = async (seed: Connection[]) => {
        const harness = await setup(seed)
        await harness.handler.restore()
        return harness
    }

    const lastConnector = () => {
        const connector = wc.FakeConnector.instances.at(-1)
        if (!connector) throw new Error('no connector was constructed')
        return connector
    }

    const withBridge = (bridge: string) =>
        V1_URI.replace(
            'bridge=https%3A%2F%2Fb.example',
            `bridge=${encodeURIComponent(bridge)}`,
        )

    /** Pairs, delivers a handshake and approves it for `accounts`. */
    const connect = async (
        accounts: string[] = ['AAAA'],
        permissions?: string[],
    ) => {
        const harness = await setup()
        await harness.handler.pair(V1_URI)
        const connector = lastConnector()
        connector.emit(
            'session_request',
            null,
            handshake(4160, undefined, permissions),
        )
        await flush()
        const proposal = harness.onProposal.mock.calls[0][0]
        await proposal.approve(accounts)
        // The real client flips this inside approveSession, which is a spy here.
        connector.connected = true
        return { ...harness, connector, proposal }
    }

    const asRequest = (message: RawInboundMessage) => {
        if (message.kind !== 'request') {
            throw new Error('expected a request message')
        }
        return message
    }

    beforeEach(() => {
        secrets.clear()
        keys.clear()
        wc.FakeConnector.instances.length = 0
        wc.FakeConnector.killSessionFails = false
        wc.FakeConnector.killSessionHangs = false
        vi.clearAllMocks()
    })

    it('pairs by registering a connector with the dApp handlers bound', async () => {
        const { handler } = await setup()

        await handler.pair(V1_URI)

        const connector = lastConnector()
        expect(connector.options.uri).toBe(V1_URI)
        expect(getConnector(connector.clientId) as unknown).toBe(connector)
        expect([...connector.listeners.keys()].sort()).toEqual([
            'algo_getEmptySignatures',
            'algo_signData',
            'algo_signTxn',
            'disconnect',
            'error',
            'session_request',
            'transport_error',
        ])
    })

    it.each([
        'http://b.example',
        'ws://b.example',
        'ws://192.168.1.10',
        'ws://localhost.evil.com',
        'ws://127.0.0.1.evil.com',
        'ws://127.0.0.1\\@evil.com',
        'ws://127.0.0.1.:52100',
    ])('refuses to pair over %s, before any socket is opened', async bridge => {
        const { handler } = await setup()

        await expect(handler.pair(withBridge(bridge))).rejects.toThrow(
            'Not a WalletConnect v1 pairing URI',
        )
        expect(wc.FakeConnector.instances).toHaveLength(0)
    })

    it.each([
        'wss://b.example',
        'ws://127.0.0.1:52100',
        'ws://localhost:52100',
        'http://[::1]:52100',
    ])('pairs over %s', async bridge => {
        const { handler } = await setup()
        const uri = withBridge(bridge)

        await handler.pair(uri)

        expect(lastConnector().options.uri).toBe(uri)
    })

    it('refuses a URI carrying two bridges — the SDK would dial the last', async () => {
        const { handler } = await setup()
        const smuggled = V1_URI.replace(
            'bridge=https%3A%2F%2Fb.example',
            'bridge=https%3A%2F%2Fb.example&bridge=http%3A%2F%2Fevil.example',
        )

        await expect(handler.pair(smuggled)).rejects.toThrow(
            'bridge must be https or wss',
        )
        expect(wc.FakeConnector.instances).toHaveLength(0)
    })

    it('reports a stored session with a cleartext bridge inactive instead of reviving it', async () => {
        const { handler, records } = await setup([
            {
                ...SEEDED,
                metadata: { ...SEEDED.metadata, bridge: 'http://b.example' },
            },
        ])

        await handler.restore()

        expect(wc.FakeConnector.instances).toHaveLength(0)
        expect((await records())[0].status).toBe('inactive')
    })

    it('expands the 4160 wildcard into every network on the proposal', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)

        lastConnector().emit('session_request', null, handshake(4160))
        await flush()

        const proposal = onProposal.mock.calls[0][0]
        expect(proposal.kind).toBe('walletconnect-v1')
        expect(proposal.peer).toEqual({
            name: 'Tinyman',
            url: 'https://tinyman.org',
            description: 'AMM',
            icons: [],
        })
        expect([...proposal.requested.networks].sort()).toEqual([
            'betanet',
            'custom',
            'mainnet',
            'testnet',
        ])
    })

    it('survives hostile peerMeta instead of unwinding out of the socket listener', async () => {
        // `peerMeta` is whatever the peer put on the wire. A numeric `name`
        // used to throw out of `handleSessionRequest`, so the dApp got no
        // `rejectSession` and the user got no sheet; non-string `icons` were
        // persisted onto the record and reached an image `uri`.
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)

        lastConnector().emit('session_request', null, {
            id: 42,
            params: [
                {
                    peerMeta: {
                        name: 42,
                        url: 'https://hostile.example',
                        description: { evil: true },
                        icons: ['https://hostile.example/i.png', 7, null, {}],
                    },
                    chainId: 4160,
                    permissions: ['algo_signTxn'],
                },
            ],
        })
        await flush()

        expect(onProposal).toHaveBeenCalledTimes(1)
        expect(onProposal.mock.calls[0][0].peer).toEqual({
            name: 'https://hostile.example',
            url: 'https://hostile.example',
            icons: ['https://hostile.example/i.png'],
        })
    })

    it('names a peer with nothing usable rather than refusing the handshake', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)

        lastConnector().emit('session_request', null, {
            id: 42,
            params: [
                {
                    peerMeta: { name: 42, url: 99, icons: 'not-an-array' },
                    chainId: 4160,
                    permissions: ['algo_signTxn'],
                },
            ],
        })
        await flush()

        expect(onProposal.mock.calls[0][0].peer).toEqual({
            name: 'Unknown dApp',
        })
    })

    it('rejects a handshake for another network rather than proposing it', async () => {
        const { handler, onProposal, onError } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()

        // The network store stands in at mainnet; 416_002 is TestNet.
        connector.emit('session_request', null, handshake(416_002))
        await flush()

        expect(connector.rejectSession).toHaveBeenCalled()
        expect(onProposal).not.toHaveBeenCalled()
        expect(onError).toHaveBeenCalled()
    })

    it('persists an approved session and moves its key into the session key store', async () => {
        const { connector, records } = await connect(['AAAA', 'BBBB'])

        const [record] = await records()
        expect(record).toMatchObject({
            id: connector.clientId,
            kind: 'walletconnect-v1',
            name: 'Tinyman',
            accounts: ['AAAA', 'BBBB'],
            secretRef: `wc1-session-key:${connector.clientId}`,
            status: 'active',
            metadata: {
                bridge: 'https://b.example',
                handshakeTopic: 'handshake-topic',
                peerId: 'peer-1',
                chainId: 4160,
                handshakeId: 42,
            },
        })
        expect(connector.approveSession).toHaveBeenCalledWith({
            chainId: 4160,
            accounts: ['AAAA', 'BBBB'],
        })
        // The record is UI-safe by construction — the key lives only in the
        // session key store, behind `secretRef`.
        expect(JSON.stringify(record)).not.toContain('a-session-key')
        expect(sessionKeys.has(connector.clientId)).toBe(true)
        expect(sessionKeys.commit).toHaveBeenCalledWith(
            connector.clientId,
            'a-session-key',
        )
    })

    it('leaves no live socket behind when committing the session key fails', async () => {
        // `approveSession` flips the connector to `connected`, which
        // `abandonPairing` then refuses to tear down: a keystore fault after
        // it would strand a live session with no record and no way to
        // disconnect it, answering every request "No session found".
        const { handler, onProposal, records } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()
        connector.emit('session_request', null, handshake(4160))
        await flush()
        vi.mocked(sessionKeys.commit).mockRejectedValueOnce(
            new Error('keystore locked'),
        )

        await expect(
            onProposal.mock.calls[0][0].approve(['AAAA']),
        ).rejects.toThrow('keystore locked')

        expect(connector.approveSession).not.toHaveBeenCalled()
        expect(await records()).toEqual([])
    })

    describe('an approval the dApp heard but the wallet could not record', () => {
        const approveUnrecorded = async () => {
            const harness = await setup()
            await harness.handler.pair(V1_URI)
            const connector = lastConnector()
            connector.approveSession.mockImplementation(({ accounts }) => {
                if (connector.connected) {
                    throw new Error('Session currently connected')
                }
                connector.connected = true
                connector.accounts = accounts
            })
            connector.emit('session_request', null, handshake(4160))
            await flush()
            const proposal = harness.onProposal.mock.calls[0][0]
            vi.spyOn(harness.store, 'upsert').mockRejectedValueOnce(
                new Error('disk full'),
            )
            await expect(proposal.approve(['AAAA'])).rejects.toThrow(
                'disk full',
            )
            return { ...harness, connector, proposal }
        }

        it('is recorded when the user tries again, without answering twice', async () => {
            const { proposal, connector, records } = await approveUnrecorded()

            await proposal.approve(['AAAA'])

            expect(await records()).toMatchObject([{ accounts: ['AAAA'] }])
            expect(connector.approveSession).toHaveBeenCalledTimes(1)
            expect(connector.updateSession).not.toHaveBeenCalled()
        })

        it('tells the dApp about other accounts picked for the second try', async () => {
            const { proposal, connector, records } = await approveUnrecorded()

            await proposal.approve(['BBBB'])

            expect(connector.updateSession).toHaveBeenCalledExactlyOnceWith({
                chainId: 4160,
                accounts: ['BBBB'],
            })
            expect(await records()).toMatchObject([{ accounts: ['BBBB'] }])
        })

        it('ends the session the dApp believes in when the user cancels instead', async () => {
            const { proposal, connector, onError } = await approveUnrecorded()

            await proposal.reject('User cancelled')

            expect(connector.killSession).toHaveBeenCalledTimes(1)
            expect(connector.transportClose).toHaveBeenCalledTimes(1)
            expect(onError).not.toHaveBeenCalled()
        })

        it('still ends it when the user cancels after a retry that came too late', async () => {
            const { proposal, connector } = await approveUnrecorded()
            const now = vi
                .spyOn(Date, 'now')
                .mockReturnValue(proposal.expiresAt + 1)
            onTestFinished(() => now.mockRestore())
            await expect(proposal.approve(['AAAA'])).rejects.toBeInstanceOf(
                WalletConnectSessionRequestExpiredError,
            )

            await proposal.reject('User cancelled')

            expect(connector.killSession).toHaveBeenCalledTimes(1)
            expect(connector.transportClose).toHaveBeenCalledTimes(1)
        })

        it.each([
            ['has no record', async () => undefined],
            [
                'cannot be looked up',
                async () => {
                    throw new Error('disk error')
                },
            ],
        ])(
            'ends a session that %s when the approval failed midway',
            async (_, get) => {
                const { handler, store, onProposal } = await setup()
                await handler.pair(V1_URI)
                const connector = lastConnector()
                connector.approveSession.mockImplementation(() => {
                    connector.connected = true
                    throw new Error('storage full')
                })
                connector.emit('session_request', null, handshake(4160))
                await flush()
                const proposal = onProposal.mock.calls[0][0]
                await expect(proposal.approve(['AAAA'])).rejects.toThrow(
                    'storage full',
                )
                vi.spyOn(store, 'get').mockImplementation(get)

                await proposal.reject('User cancelled')

                expect(connector.killSession).toHaveBeenCalledTimes(1)
            },
        )
    })

    describe('a second handshake proposed before the first was approved', () => {
        const approveFirstOfTwo = async () => {
            const harness = await setup()
            await harness.handler.pair(V1_URI)
            const connector = lastConnector()
            connector.emit('session_request', null, handshake(4160, 42))
            connector.emit('session_request', null, handshake(4160, 43))
            await flush()
            const [[first], [second]] = harness.onProposal.mock.calls
            await first.approve(['AAAA'])
            connector.connected = true
            return { ...harness, connector, second }
        }

        it('leaves the approved session alone when it is declined', async () => {
            const { second, connector, records, onError } =
                await approveFirstOfTwo()

            await second.reject('User cancelled')

            expect(connector.killSession).not.toHaveBeenCalled()
            expect(connector.transportClose).not.toHaveBeenCalled()
            expect(getConnector(connector.clientId)).toBe(connector)
            expect(await records()).toHaveLength(1)
            expect(onError).not.toHaveBeenCalled()
        })

        it('refuses to approve it over the session', async () => {
            const { second, records } = await approveFirstOfTwo()

            await expect(second.approve(['BBBB'])).rejects.toBeInstanceOf(
                WalletConnectInvalidSessionError,
            )
            expect(await records()).toMatchObject([{ accounts: ['AAAA'] }])
        })
    })

    it('stores session keys in the keystore when no store is injected', async () => {
        const store = memoryStore()
        const onProposal = vi.fn<(proposal: ConnectionProposal) => void>()
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
        })
        await handler.initialize({
            store,
            onProposal,
            onMessage: vi.fn(),
            onDisconnected: vi.fn(),
            onError: vi.fn(),
        })
        await handler.pair(V1_URI)
        const connector = lastConnector()
        connector.emit('session_request', null, handshake(4160))
        await flush()

        await onProposal.mock.calls[0][0].approve(['AAAA'])

        expect(secrets.has(`wc1-session-key:${connector.clientId}`)).toBe(true)
        expect(keys.size).toBe(0)
    })

    it('refuses to approve a proposal that has already expired', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)
        lastConnector().emit('session_request', null, handshake(4160))
        await flush()
        const proposal = onProposal.mock.calls[0][0]
        // Spying on Date.now rather than installing fake timers: `flush`
        // below relies on a real setTimeout.
        const now = vi
            .spyOn(Date, 'now')
            .mockReturnValue(proposal.expiresAt + 1)

        await expect(proposal.approve(['AAAA'])).rejects.toThrow()

        expect(lastConnector().approveSession).not.toHaveBeenCalled()
        now.mockRestore()
    })

    it('stamps the approved accounts onto every inbound request', async () => {
        // Two accounts, neither of which is this file's default, so the
        // assertion cannot be satisfied by a hardcoded list. This is THE
        // security property of the design, so its test should be the least
        // ambiguous in the file rather than the most.
        const { connector, onMessage } = await connect(['BBBB', 'CCCC'])

        connector.emit('algo_signTxn', null, {
            id: 7,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        const message = asRequest(onMessage.mock.calls[0][0])
        expect(message.connectionId).toBe(connector.clientId)
        expect(message.correlationId).toBe('7')
        // The handler declares this; the neutral layer no longer assumes it.
        expect(message.sourceType).toBe('walletconnect')
        // The property that stops a session approved for A signing for B.
        expect(message.authorizedAccounts).toEqual(['BBBB', 'CCCC'])
        expect(message.rawOperation).toEqual({
            type: 'sign-transactions',
            params: [{ txn: 'dHhu' }],
        })
    })

    // The connections settings list sorts on `lastActiveAt`; nothing bumped it
    // after approval, so the order was frozen at approval time forever.
    it('advances the stored lastActiveAt when a request arrives', async () => {
        const { connector, records } = await connect()
        const approvedAt = (await records())[0].lastActiveAt
        const now = vi.spyOn(Date, 'now').mockReturnValue(approvedAt + 60_000)

        connector.emit('algo_signTxn', null, {
            id: 7,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        expect((await records())[0].lastActiveAt).toBe(approvedAt + 60_000)
        now.mockRestore()
    })

    it('stamps the connection peer identity onto every inbound request', async () => {
        // A distinctive peer identity, not the file's 'Tinyman' default, so a
        // mutant that hardcodes or drops `peer` cannot survive. This becomes
        // the anti-spoofing `sourceMetadata` shown on the signing sheet —
        // stamped from the approved session snapshot, not re-read from the
        // live connector.
        const { handler, onProposal, onMessage } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()

        connector.emit('session_request', null, {
            id: 42,
            params: [
                {
                    peerMeta: {
                        name: 'Distinctive V1 Dapp',
                        url: 'https://distinctive-v1-dapp.example',
                        description: 'A distinctive test dapp',
                        icons: ['https://distinctive-v1-dapp.example/icon.png'],
                    },
                    chainId: 4160,
                    permissions: ['algo_signTxn'],
                },
            ],
        })
        await flush()
        const proposal = onProposal.mock.calls[0][0]
        await proposal.approve(['AAAA'])
        connector.connected = true

        connector.emit('algo_signTxn', null, {
            id: 7,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        const message = asRequest(onMessage.mock.calls[0][0])
        expect(message.peer).toEqual({
            name: 'Distinctive V1 Dapp',
            url: 'https://distinctive-v1-dapp.example',
            description: 'A distinctive test dapp',
            icons: ['https://distinctive-v1-dapp.example/icon.png'],
        })
    })

    it('forwards the legacy arbitrary-data list, which the ARC-60 gate alone would refuse', async () => {
        const { connector, onMessage } = await connect(undefined, [
            'algo_signData',
        ])

        connector.emit('algo_signData', null, {
            id: 8,
            params: [{ data: 'ZGF0YQ==', signer: 'AAAA', chainId: 4160 }],
        })
        await flush()

        const message = asRequest(onMessage.mock.calls[0][0])
        expect(message.rawOperation.type).toBe('sign-data')
        expect(message.rawOperation.params).toEqual([
            { data: 'ZGF0YQ==', signer: 'AAAA', chainId: 4160 },
        ])
    })

    it('rejects a legacy sign-data item whose own chainId names a different network, even though the session chain id is acceptable', async () => {
        // Session approved with the 4160 wildcard (acceptable on any
        // network), but this item claims TestNet's chain id while the
        // network store stands in at mainnet — the per-item check must
        // catch what the session-level check alone would miss.
        const { connector, onMessage, onError } = await connect(undefined, [
            'algo_signData',
        ])

        connector.emit('algo_signData', null, {
            id: 11,
            params: [{ data: 'ZGF0YQ==', signer: 'AAAA', chainId: 416_002 }],
        })
        await flush()

        expect(onMessage).not.toHaveBeenCalled()
        expect(connector.rejectRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 11 }),
        )
        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({
                    messageKey: 'errors.walletconnect.invalid_network_body',
                }),
            }),
            expect.anything(),
        )
    })

    it('declines a wrong-network request with the wrong-network copy, not the generic signing one', async () => {
        // The gate's `reason` is developer English written for the peer;
        // wrapped in the generic class the user is told a signing request
        // failed instead of which network to switch to.
        keys.set('c1', 'restored-key')
        const onTestNet: Connection = {
            ...SEEDED,
            metadata: { ...SEEDED.metadata, chainId: 416_002 },
        }
        const { onError, onMessage } = await setupRestored([onTestNet])
        const connector = lastConnector()

        connector.emit('algo_signTxn', null, { id: 12, ...SIGN_TXN_FRAME })
        await flush()

        expect(onMessage).not.toHaveBeenCalled()
        expect(onError).toHaveBeenCalledWith(
            expect.objectContaining({
                metadata: expect.objectContaining({
                    messageKey: 'errors.walletconnect.invalid_network_body',
                }),
            }),
            expect.anything(),
        )
    })

    it('reports a request the gate refuses as a declined request, not a signing failure', async () => {
        const { connector, onMessage, onError } = await connect()

        connector.emit('algo_signTxn', null, { id: 13, params: [[]] })
        await flush()

        expect(onMessage).not.toHaveBeenCalled()
        expect(connector.rejectRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 13 }),
        )
        expect(onError).toHaveBeenCalledWith(
            expect.any(WalletConnectDeclinedRequestError),
            expect.anything(),
        )
    })

    it.each([
        ['algo_signTxn', ['algo_signData'], SIGN_TXN_FRAME],
        [
            'algo_signData',
            ['algo_signTxn'],
            {
                id: 7,
                params: [{ data: 'ZGF0YQ==', signer: 'AAAA', chainId: 4160 }],
            },
        ],
    ])(
        'refuses %s on a session that was not granted it',
        async (method, permissions, frame) => {
            keys.set('c1', 'restored-key')
            const { onError, onMessage } = await setupRestored([
                {
                    ...SEEDED,
                    metadata: {
                        ...SEEDED.metadata,
                        chainId: 4160,
                        permissions,
                    },
                },
            ])
            const connector = lastConnector()

            connector.emit(method, null, frame)
            await flush()

            expect(onMessage).not.toHaveBeenCalled()
            expect(connector.rejectRequest).toHaveBeenCalledWith(
                expect.objectContaining({ id: 7 }),
            )
            expect(onError).toHaveBeenCalledWith(
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        messageKey: 'errors.walletconnect.permission_body',
                    }),
                }),
                expect.anything(),
            )
        },
    )

    it.each([
        ['missing', undefined],
        ['empty', []],
        // Also catches a genuinely approved full grant that kept no origin:
        // the record cannot tell it apart, so it is asked to connect again.
        [
            'origin-less every-method',
            ['algo_getAccounts', 'algo_signTxn', 'algo_signData'],
        ],
    ])(
        'ends a legacy session with a %s method list with the dApp, then pairs afresh',
        async (_, permissions) => {
            keys.set('c1', 'restored-key')
            const legacy = {
                ...SEEDED,
                metadata: {
                    ...SEEDED.metadata,
                    chainId: 4160,
                    permissions,
                    permissionsApproved: undefined,
                },
            } as WalletConnectV1Connection
            const { handler, records, onProposal } = await setupRestored([
                legacy,
            ])

            expect(lastConnector().killSession).toHaveBeenCalled()
            expect(getConnector('c1')).toBeUndefined()
            expect(keys.has('c1')).toBe(false)
            expect(await records()).toEqual([])
            expect(handler.methodsFor(legacy)).toEqual([])

            await handler.pair(V1_URI)
            lastConnector().emit('session_request', null, handshake(4160))
            await flush()
            const [[proposal]] = onProposal.mock.calls
            const approved = await proposal.approve(['AAAA'])

            expect(approved.metadata).toMatchObject({
                permissionsApproved: true,
            })
            expect(handler.methodsFor(approved)).toEqual(['algo_signTxn'])
        },
    )

    it.each([
        {
            name: 'a scoped grant',
            permissions: ['algo_signTxn'],
            origin: undefined,
        },
        {
            name: 'a full grant with an origin',
            permissions: ['algo_getAccounts', 'algo_signTxn', 'algo_signData'],
            origin: { source: 'qr' } as const,
        },
    ])(
        'restores historical approval with $name',
        async ({ permissions, origin }) => {
            keys.set('c1', 'restored-key')
            const approvedBefore = {
                ...SEEDED,
                origin,
                metadata: {
                    ...SEEDED.metadata,
                    permissions,
                    permissionsApproved: undefined,
                },
            }
            const { handler } = await setupRestored([approvedBefore])

            expect(getConnector('c1')).toBeDefined()
            expect(handler.methodsFor(approvedBefore)).toEqual(permissions)
        },
    )

    it.each([[[]], [['sign_transaction']]])(
        'rejects a handshake whose permissions %j name no Algorand method',
        async permissions => {
            const { handler, onProposal, onError } = await setup()
            await handler.pair(V1_URI)
            const connector = lastConnector()

            connector.emit(
                'session_request',
                null,
                handshake(4160, undefined, permissions),
            )
            await flush()

            expect(connector.rejectSession).toHaveBeenCalled()
            expect(onProposal).not.toHaveBeenCalled()
            expect(onError).toHaveBeenCalledWith(
                expect.objectContaining({
                    metadata: expect.objectContaining({
                        messageKey: 'errors.walletconnect.permission_body',
                    }),
                }),
                expect.anything(),
            )
        },
    )

    it('does not restore inside initialize; the registry runs restore', async () => {
        keys.set('c1', 'restored-key')

        await setup([SEEDED])

        expect(wc.FakeConnector.instances).toHaveLength(0)
        expect(getConnector('c1')).toBeUndefined()
    })

    it('rejects respond when the peer is unreachable, and delivers on the retry', async () => {
        // Driven through a real registry: the once-only guard lives there,
        // and this proves the handler's delivery failure releases it rather
        // than consuming the one answer.
        const registry = createConnectionRegistry({ store: memoryStore() })
        registry.register(
            createWalletConnectV1Handler({
                chainId: 'algorand',
                getNetworkId: testGetNetworkId,
                sessionKeys,
            }),
        )
        const onProposal = vi.fn<(proposal: ConnectionProposal) => void>()
        const onMessage = vi.fn<(message: InboundMessage) => void>()
        registry.subscribeToProposals(onProposal)
        registry.subscribeToMessages(onMessage)
        await registry.initialize()
        await registry.pair(V1_URI)
        const connector = lastConnector()
        connector.emit('session_request', null, handshake(4160))
        await flush()
        await onProposal.mock.calls[0][0].approve(['AAAA'])
        connector.connected = true
        connector.emit('algo_signTxn', null, {
            id: 7,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()
        const message = onMessage.mock.calls[0][0]
        if (message.kind !== 'request') throw new Error('expected a request')

        // A dead socket with no peer to recreate against: the revival fails.
        connector._transport.connected = false
        connector.peerId = ''
        await expect(
            message.respond({ type: 'sign-transactions', signed: ['c2ln'] }),
        ).rejects.toThrow()
        expect(connector.approveRequest).not.toHaveBeenCalled()

        connector._transport.connected = true
        await message.respond({ type: 'sign-transactions', signed: ['c2ln'] })

        expect(connector.approveRequest).toHaveBeenCalledTimes(1)
        await registry.teardown()
    })

    it('rejects a request that belongs to no stored session instead of forwarding it', async () => {
        const { handler, onMessage } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()

        connector.emit('algo_signTxn', null, {
            id: 9,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        expect(onMessage).not.toHaveBeenCalled()
        expect(connector.rejectRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 9 }),
        )
    })

    it('rebuilds a stored session from its stored session key', async () => {
        keys.set('c1', 'restored-key')

        const { handler } = await setup([SEEDED])
        const restored = await handler.restore()

        expect(restored).toHaveLength(1)
        expect(restored[0].status).toBe('active')
        expect(getConnector('c1')).toBeDefined()
        expect(wc.FakeConnector.instances).toHaveLength(1)
        expect(wc.FakeConnector.instances[0].options.session).toMatchObject({
            clientId: 'c1',
            key: 'restored-key',
            bridge: 'https://b.example',
            peerId: 'peer-1',
        })
    })

    it('restores only grants issued after an account was removed and re-added', async () => {
        keys.set('c1', 'old-key')
        keys.set('c2', 'new-key')
        const fresh = {
            ...SEEDED,
            id: 'c2',
            secretRef: 'wc1-session-key:c2',
            createdAt: 11,
        }
        const { handler } = await setup([SEEDED, fresh], {
            shouldRevokeForAccountRemoval: ({ createdAt }) => createdAt <= 10,
        })

        const restored = await handler.restore()

        expect(restored.map(({ id }) => id)).toEqual(['c2'])
        expect(
            wc.FakeConnector.instances.find(({ clientId }) => clientId === 'c1')
                ?.killSession,
        ).toHaveBeenCalled()
        expect(getConnector('c1')).toBeUndefined()
        expect(keys.has('c1')).toBe(false)
        expect(getConnector('c2')).toBeDefined()
    })

    it('refuses a request on a live session that came to hold a removed account', async () => {
        keys.set('c1', 'restored-key')
        let isRevoked = false
        const { handler, onMessage, onError } = await setup([SEEDED], {
            shouldRevokeForAccountRemoval: () => isRevoked,
        })
        await handler.restore()
        const connector = lastConnector()
        isRevoked = true

        connector.emit('algo_signTxn', null, {
            id: 9,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        expect(onMessage).not.toHaveBeenCalled()
        expect(connector.rejectRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 9 }),
        )
        expect(onError).toHaveBeenCalledWith(
            expect.any(WalletConnectInvalidSessionError),
            expect.objectContaining({ connectionId: 'c1' }),
        )
    })

    it('closes every bridge socket on teardown and reopens the sessions on restore', async () => {
        // A socket left open after teardown has no context to answer from, so
        // every frame on it would throw; restore rebuilds it from the stored key.
        keys.set('c1', 'restored-key')
        const { handler } = await setupRestored([SEEDED])
        const old = lastConnector()
        await handler.teardown()

        expect(old.transportClose).toHaveBeenCalledTimes(1)
        expect(old.listeners.size).toBe(0)
        expect(() =>
            old.emit('algo_signTxn', null, { id: 5, params: [[]] }),
        ).not.toThrow()
        expect(old.killSession).not.toHaveBeenCalled()
        expect(keys.get('c1')).toBe('restored-key')

        const onMessage = vi.fn<(message: RawInboundMessage) => void>()
        await handler.initialize({
            store: memoryStore([SEEDED]),
            onProposal: vi.fn(),
            onMessage,
            onDisconnected: vi.fn(),
            onRequestExpired: vi.fn(),
            onRequestWithdrawn: vi.fn(),
            onError: vi.fn(),
        })
        await handler.restore()

        expect(wc.FakeConnector.instances).toHaveLength(2)
        const reopened = lastConnector()
        reopened.emit('algo_signTxn', null, {
            id: 5,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()

        expect(onMessage).toHaveBeenCalledTimes(1)
        const message = asRequest(onMessage.mock.calls[0][0])
        expect(message.correlationId).toBe('5')
        expect(message.authorizedAccounts).toEqual(['AAAA'])
    })

    it('answers a request surfaced before teardown through the reopened socket', async () => {
        keys.set('c1', 'restored-key')
        const first = await setupRestored([SEEDED])
        const old = lastConnector()
        old.emit('algo_signTxn', null, { id: 5, params: [[{ txn: 'dHhu' }]] })
        await flush()
        const message = asRequest(first.onMessage.mock.calls[0][0])
        await first.handler.teardown()
        await first.handler.initialize({
            store: memoryStore([SEEDED]),
            onProposal: vi.fn(),
            onMessage: vi.fn(),
            onDisconnected: vi.fn(),
            onRequestExpired: vi.fn(),
            onRequestWithdrawn: vi.fn(),
            onError: vi.fn(),
        })
        await first.handler.restore()
        const reopened = lastConnector()

        await message.respond({ type: 'sign-transactions', signed: ['c2ln'] })

        expect(reopened).not.toBe(old)
        expect(reopened.approveRequest).toHaveBeenCalledWith({
            id: 5,
            result: ['c2ln'],
        })
        expect(old.approveRequest).not.toHaveBeenCalled()
    })

    it('never shares connectors between handler instances', async () => {
        // A UI realm constructs its own handler for descriptors alone; it must
        // not be able to reach, rebind or answer through another's sockets.
        keys.set('c1', 'restored-key')
        await setupRestored([SEEDED])
        const owner = lastRegistry()
        const other = await setupRestored([])

        expect(owner.get('c1')).toBeDefined()
        expect(lastRegistry().get('c1')).toBeUndefined()
        await expect(
            other.handler.deliverApprove('c1', 5, ['c2ln']),
        ).rejects.toThrow('No WalletConnect connector for client c1')
    })

    it('reconnect revives the sockets the platform suspended and leaves open ones alone', async () => {
        keys.set('c1', 'restored-key')
        keys.set('c2', 'restored-key')
        const { handler } = await setupRestored([
            SEEDED,
            { ...SEEDED, id: 'c2' },
        ])
        const [suspended, open] = wc.FakeConnector.instances
        suspended._transport.connected = false

        handler.reconnect()

        expect(wc.FakeConnector.instances).toHaveLength(3)
        const fresh = wc.FakeConnector.instances[2]
        expect(fresh.options.session).toMatchObject({ clientId: 'c1' })
        expect(getConnector('c1') as unknown).toBe(fresh)
        expect(getConnector('c2') as unknown).toBe(open)
        // Bound like the original, so the revived session still answers.
        expect([...fresh.listeners.keys()]).toContain('algo_signTxn')
    })

    it('delivers a resumed request by client id through its own connector', async () => {
        keys.set('c1', 'restored-key')
        const { handler } = await setupRestored([SEEDED])
        const connector = lastConnector()

        await handler.deliverApprove('c1', 9, ['c2ln'])
        const declined = new Error('declined')
        await handler.deliverReject('c1', 10, declined)

        expect(connector.approveRequest).toHaveBeenCalledWith({
            id: 9,
            result: ['c2ln'],
        })
        expect(connector.rejectRequest).toHaveBeenCalledWith({
            id: 10,
            error: { message: 'An error occurred during signing' },
        })
    })

    it('sanitizes live signing errors and preserves the user rejection message', async () => {
        keys.set('c1', 'restored-key')
        const { onMessage } = await setupRestored([SEEDED])
        const connector = lastConnector()

        connector.emit('algo_signTxn', null, {
            id: 9,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()
        await asRequest(onMessage.mock.calls[0][0]).reject(
            new Error('RPC unavailable'),
        )

        connector.emit('algo_signTxn', null, {
            id: 10,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()
        await asRequest(onMessage.mock.calls[1][0]).reject(
            new DappRequestRejectedError(),
        )

        expect(connector.rejectRequest.mock.calls).toEqual([
            [{ id: 9, error: { message: 'An error occurred during signing' } }],
            [{ id: 10, error: { message: 'User rejected' } }],
        ])
    })

    it('relays an ARC-0001 rejection with its data, and drops data from any other error', async () => {
        keys.set('c1', 'restored-key')
        const { onMessage } = await setupRestored([SEEDED])
        const connector = lastConnector()
        const withData = (name: string, message: string) =>
            Object.assign(new Error(message), {
                name,
                code: 4300,
                data: { index: 1, field: 'fee' },
            })

        connector.emit('algo_signTxn', null, {
            id: 11,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()
        await asRequest(onMessage.mock.calls[0][0]).reject(
            withData('Arc0001Error', 'Invalid fee'),
        )

        connector.emit('algo_signTxn', null, {
            id: 12,
            params: [[{ txn: 'dHhu' }]],
        })
        await flush()
        await asRequest(onMessage.mock.calls[1][0]).reject(
            withData('Error', 'node at https://private.example failed'),
        )

        expect(connector.rejectRequest.mock.calls).toEqual([
            [
                {
                    id: 11,
                    error: {
                        message: 'Invalid fee',
                        code: 4300,
                        data: { index: 1, field: 'fee' },
                    },
                },
            ],
            [
                {
                    id: 12,
                    error: {
                        message: 'An error occurred during signing',
                        code: 4300,
                    },
                },
            ],
        ])
    })

    it('answers algo_getEmptySignatures for the session accounts without prompting', async () => {
        keys.set('c1', 'restored-key')
        const adapter = dappRequestAdapterFor({
            chainId: 'algorand',
            networkId: testGetNetworkId(),
        } as const)
        if (!adapter) throw new Error('no Algorand adapter registered')
        const emptySignaturesFor = vi
            .spyOn(adapter, 'emptySignaturesFor')
            .mockReturnValue({ AAAA: 'gA==' })
        onTestFinished(() => emptySignaturesFor.mockRestore())
        const { onMessage, onError } = await setupRestored([SEEDED])
        const connector = lastConnector()

        connector.emit('algo_getEmptySignatures', null, {
            id: 11,
            params: [
                {
                    chainId:
                        adapter.walletConnect.caip2ChainIdFor(
                            testGetNetworkId(),
                        ),
                },
            ],
        })
        await flush()

        expect(emptySignaturesFor).toHaveBeenCalledWith(['AAAA'])
        expect(connector.approveRequest).toHaveBeenCalledWith({
            id: 11,
            result: { AAAA: 'gA==' },
        })
        expect(onMessage).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
    })

    it('refuses algo_getEmptySignatures, silently, for a session on another network', async () => {
        keys.set('c1', 'restored-key')
        const { onError } = await setupRestored([
            { ...SEEDED, metadata: { ...SEEDED.metadata, chainId: 416_002 } },
        ])
        const connector = lastConnector()

        connector.emit('algo_getEmptySignatures', null, {
            id: 12,
            params: [{}],
        })
        await flush()

        expect(connector.approveRequest).not.toHaveBeenCalled()
        expect(connector.rejectRequest).toHaveBeenCalledWith(
            expect.objectContaining({ id: 12 }),
        )
        expect(onError).not.toHaveBeenCalled()
    })

    it('swallows a background reject that cannot be delivered', async () => {
        const { handler } = await setup()

        expect(() =>
            handler.deliverRejectInBackground('missing', 1, new Error('x')),
        ).not.toThrow()
        await flush()
    })

    it('reports a session whose key is gone as inactive rather than dropping it', async () => {
        const { handler, records } = await setup([SEEDED])

        const restored = await handler.restore()

        // Dropping it would make the dApp vanish from settings while its
        // unusable record stayed on disk.
        expect(restored).toHaveLength(1)
        expect(restored[0].status).toBe('inactive')
        expect((await records())[0].status).toBe('inactive')
        expect(wc.FakeConnector.instances).toHaveLength(0)
    })

    it('releases the session key of a malformed record it drops', async () => {
        // Reconciliation only touches the store, so a record omitted from the
        // restored set leaves its keystore entry with nothing left pointing at
        // it; only `disconnect` releases one otherwise.
        keys.set('c1', 'restored-key')
        const malformed = {
            ...SEEDED,
            metadata: { ...SEEDED.metadata, bridge: undefined },
        } as unknown as Connection

        const { handler } = await setup([malformed])
        const restored = await handler.restore()

        expect(restored).toEqual([])
        expect(keys.has('c1')).toBe(false)
    })

    it('drops a stored record whose permissions are not all strings', async () => {
        // Both writers produce `string[]`, so only a corrupt row gets here,
        // but the settings screen maps `permissions` without checking, and v2
        // guards its `methods` the same way.
        keys.set('c1', 'restored-key')
        const corrupt = {
            ...SEEDED,
            metadata: { ...SEEDED.metadata, permissions: ['algo_signTxn', 7] },
        } as unknown as Connection

        const { handler } = await setup([corrupt])

        expect(await handler.restore()).toEqual([])
    })

    it('keeps restoring the other sessions when one key read faults', async () => {
        // Un-caught, one bad read aborts `revive` for every session after it:
        // `bootHandler` skips reconcile, and the survivors sit `active` in
        // settings with no socket until the next launch.
        const second: Connection = { ...SEEDED, id: 'c2' }
        keys.set('c2', 'restored-key')
        const { handler, records } = await setup([SEEDED, second])
        vi.mocked(sessionKeys.read).mockRejectedValueOnce(
            new Error('decrypt failed'),
        )

        const restored = await handler.restore()

        expect(restored).toHaveLength(2)
        expect(restored.find(c => c.id === 'c1')?.status).toBe('inactive')
        expect(restored.find(c => c.id === 'c2')?.status).toBe('active')
        expect((await records()).find(c => c.id === 'c2')?.status).toBe(
            'active',
        )
    })

    it('reports a session whose connector could not be rebuilt as inactive', async () => {
        // Settings renders `status` as the user-visible Connected badge, so
        // leaving `active` on a session with no socket makes the list lie.
        keys.set('c1', 'restored-key')
        const broken: Connection = {
            ...SEEDED,
            metadata: { ...SEEDED.metadata, bridge: 'not-a-bridge' },
        }

        const { handler, records, onError } = await setup([broken])
        const restored = await handler.restore()

        expect(onError).toHaveBeenCalled()
        expect(restored[0].status).toBe('inactive')
        expect((await records())[0].status).toBe('inactive')
    })

    describe('idle sessions', () => {
        const IDLE: Connection = {
            ...SEEDED,
            id: 'idle',
            secretRef: 'wc1-session-key:idle',
            lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
        }
        const RECENT: Connection = {
            ...SEEDED,
            id: 'recent',
            secretRef: 'wc1-session-key:recent',
            lastActiveAt: Date.now() - 10 * ONE_DAY,
        }

        const boot = async (seed: Connection[]) => {
            const store = memoryStore(seed)
            const registry = createConnectionRegistry({ store })
            registry.register(
                createWalletConnectV1Handler({
                    chainId: 'algorand',
                    getNetworkId: testGetNetworkId,
                    sessionKeys,
                }),
            )
            const onError = vi.fn()
            registry.subscribeToErrors(onError)
            await registry.initialize()
            return { store, onError }
        }

        const connectorOf = (id: string) => {
            const connector = wc.FakeConnector.instances.find(
                instance => instance.clientId === id,
            )
            if (!connector) throw new Error(`no connector for ${id}`)
            return connector
        }

        it('ends a session idle past the timeout and keeps a recent one', async () => {
            keys.set('idle', 'idle-key')
            keys.set('recent', 'recent-key')

            const { store, onError } = await boot([IDLE, RECENT])

            expect(connectorOf('idle').killSession).toHaveBeenCalled()
            expect(connectorOf('recent').killSession).not.toHaveBeenCalled()
            expect(getConnector('idle')).toBeUndefined()
            expect(sessionKeys.has('idle')).toBe(false)
            const remaining = await store.list()
            expect(remaining.map(({ id }) => id)).toEqual(['recent'])
            expect(remaining[0]).toMatchObject({
                status: 'active',
                lastActiveAt: RECENT.lastActiveAt,
            })
            expect(onError).not.toHaveBeenCalled()
        })

        it('still finishes booting and drops the record when the dApp cannot be told', async () => {
            wc.FakeConnector.killSessionFails = true
            keys.set('idle', 'idle-key')

            const { store, onError } = await boot([IDLE])

            expect(connectorOf('idle').killSession).toHaveBeenCalled()
            expect(await store.list()).toEqual([])
            expect(sessionKeys.has('idle')).toBe(false)
            expect(onError).not.toHaveBeenCalled()
        })

        it('stops waiting on a dApp that never acknowledges, so the boot completes', async () => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
            onTestFinished(() => {
                vi.useRealTimers()
            })
            wc.FakeConnector.killSessionHangs = true
            keys.set('idle', 'idle-key')
            keys.set('recent', 'recent-key')

            const booting = boot([IDLE, RECENT])
            await vi.advanceTimersByTimeAsync(IDLE_END_TIMEOUT_MS)
            const { store } = await booting

            expect(connectorOf('idle').killSession).toHaveBeenCalled()
            expect((await store.list()).map(({ id }) => id)).toEqual(['recent'])
        })

        it('removes an idle session whose key is gone without contacting the dApp', async () => {
            const { store } = await boot([IDLE])

            expect(wc.FakeConnector.instances).toHaveLength(0)
            expect(await store.list()).toEqual([])
        })
    })

    it('disconnecting kills the session and clears the key, connector and record', async () => {
        keys.set('c1', 'restored-key')
        const { handler, records } = await setupRestored([SEEDED])
        const connector = lastConnector()

        await handler.disconnect('c1')

        expect(connector.killSession).toHaveBeenCalled()
        expect(getConnector('c1')).toBeUndefined()
        expect(sessionKeys.has('c1')).toBe(false)
        expect(await records()).toEqual([])
    })

    it('routes a peer-initiated disconnect through the registry', async () => {
        keys.set('c1', 'restored-key')
        const { onDisconnected } = await setupRestored([SEEDED])

        lastConnector().emit('disconnect', null, null)
        await flush()

        expect(onDisconnected).toHaveBeenCalledWith('c1')
        expect(getConnector('c1')).toBeUndefined()
        expect(sessionKeys.has('c1')).toBe(false)
    })

    it('ignores the bridge replaying the handshake it already approved', async () => {
        const { connector, onProposal, onError } = await connect()
        onProposal.mockClear()

        connector.emit('session_request', null, handshake(4160, 42))
        await flush()

        expect(onProposal).not.toHaveBeenCalled()
        expect(onError).not.toHaveBeenCalled()
    })

    it('never lets a listener reject into the SDK, which has nowhere to put it', async () => {
        // A frame that arrives before initialize (or after teardown) makes the
        // handler's context lookup throw. Unguarded, that rejects inside the
        // connector's own listener and escapes as an unhandled rejection —
        // which vitest fails the file for, so this test is the guard.
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        await handler.pair(V1_URI)

        lastConnector().emit('algo_signTxn', null, {
            id: 3,
            params: [[{ txn: 'dHhu' }]],
        })

        await expect(flush()).resolves.toBeUndefined()
    })

    it('emits one proposal when the bridge replays an unapproved pairing handshake', async () => {
        // The sweep recreates a not-yet-approved connector and the bridge
        // replays the topic's pending history. There is no stored record yet,
        // so the connected+stored guard cannot catch it: web rejects the live
        // pairing as "already pending", native queues a second sheet whose
        // Cancel tears the approved connector down.
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()

        connector.emit('session_request', null, handshake(4160))
        await flush()
        connector.emit('session_request', null, handshake(4160))
        await flush()

        expect(onProposal).toHaveBeenCalledTimes(1)
    })

    it('proposes again for a genuinely new handshake on the same pairing', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()

        connector.emit('session_request', null, handshake(4160, 42))
        await flush()
        connector.emit('session_request', null, handshake(4160, 43))
        await flush()

        expect(onProposal).toHaveBeenCalledTimes(2)
    })

    it('proposes again after the previous pairing was declined', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI)
        const connector = lastConnector()
        connector.emit('session_request', null, handshake(4160))
        await flush()
        await onProposal.mock.calls[0][0].reject('user declined')

        await handler.pair(V1_URI)
        lastConnector().emit('session_request', null, handshake(4160))
        await flush()

        expect(onProposal).toHaveBeenCalledTimes(2)
    })

    it('refuses a fresh handshake on a settled session', async () => {
        const { connector, onProposal, onError } = await connect()
        onProposal.mockClear()

        // A different id is a peerMeta-overwrite attempt, not a replay.
        connector.emit('session_request', null, handshake(4160, 99))
        await flush()

        expect(onProposal).not.toHaveBeenCalled()
        expect(onError).toHaveBeenCalled()
    })

    it('writes the origin handed to pair onto the approved record', async () => {
        const origin: ConnectionOrigin = {
            source: 'external-browser',
            browserName: 'safari',
        }
        const { handler, onProposal, records } = await setup()
        await handler.pair(V1_URI, { origin })
        lastConnector().emit('session_request', null, handshake(4160))
        await flush()

        const connection = await onProposal.mock.calls[0][0].approve(['AAAA'])

        expect(connection.origin).toEqual(origin)
        expect((await records())[0].origin).toEqual(origin)
    })

    it('carries the requester origin handed to pair onto the proposal', async () => {
        const { handler, onProposal } = await setup()
        await handler.pair(V1_URI, {
            origin: {
                source: 'in-app',
                requesterOrigin: 'https://dapp.example',
            },
        })
        lastConnector().emit('session_request', null, handshake(4160))
        await flush()

        expect(onProposal.mock.calls[0][0].requesterOrigin).toBe(
            'https://dapp.example',
        )
    })

    it('approves without an origin when pair was given none', async () => {
        const { connector, records } = await connect()

        expect(connector.approveSession).toHaveBeenCalled()
        expect((await records())[0]).not.toHaveProperty('origin')
    })

    it('abandonPairing tears down a pairing that never produced a session', async () => {
        const { handler, onProposal } = await setup()
        const pairingId = await handler.pair(V1_URI)
        const connector = lastConnector()

        handler.abandonPairing(pairingId)
        connector.emit('session_request', null, handshake(4160))
        await flush()

        expect(connector.transportClose).toHaveBeenCalled()
        expect(getConnector(pairingId)).toBeUndefined()
        expect(onProposal).not.toHaveBeenCalled()
    })

    it('scopes a pairing-phase failure to the pairing id', async () => {
        const { handler, onError } = await setup()
        const pairingId = await handler.pair(V1_URI)

        // The network store stands in at mainnet; 416_002 is TestNet.
        lastConnector().emit('session_request', null, handshake(416_002))
        await flush()

        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][1]).toEqual({ pairingId })
    })

    it('scopes a failure on an approved session to the connection id', async () => {
        const { connector, onError } = await connect()

        // No request id: the frame can only be dropped and reported.
        connector.emit('algo_signTxn', null, { params: [[{ txn: 'dHhu' }]] })
        await flush()

        expect(onError).toHaveBeenCalledTimes(1)
        expect(onError.mock.calls[0][1]).toEqual({
            connectionId: connector.clientId,
        })
    })

    it('scopesFor expands the 4160 wildcard and pins an explicit chain id', () => {
        const registry = createConnectionRegistry({ store: memoryStore() })
        registry.register(
            createWalletConnectV1Handler({
                chainId: 'algorand',
                getNetworkId: testGetNetworkId,
                sessionKeys,
            }),
        )
        const at = (chainId: number): Connection => ({
            ...SEEDED,
            metadata: { ...SEEDED.metadata, chainId },
        })

        expect(
            registry
                .scopesFor(at(4160))
                .map(scope => scope.networkId)
                .sort(),
        ).toEqual(['betanet', 'custom', 'mainnet', 'testnet'])
        expect(
            registry.scopesFor(at(416_001)).map(scope => scope.networkId),
        ).toEqual(['mainnet'])
    })

    it('scopesFor is empty, not a throw, for an own-kind record with no metadata', () => {
        // `restore()` already proves malformed own-kind records reach the
        // store; `matchesChainScope` must not be the place they blow up.
        const registry = createConnectionRegistry({ store: memoryStore() })
        registry.register(
            createWalletConnectV1Handler({
                chainId: 'algorand',
                getNetworkId: testGetNetworkId,
                sessionKeys,
            }),
        )
        const { metadata: _metadata, ...noMetadata } = SEEDED

        expect(registry.scopesFor(noMetadata)).toEqual([])
    })

    it('reads the peer through the shared toPeer', async () => {
        const { handler } = await setup()
        await handler.pair(V1_URI)

        lastConnector().emit('session_request', null, handshake(4160))
        await flush()

        expect(toPeer).toHaveBeenCalledTimes(1)
    })

    it('declining a proposal closes the pairing socket instead of leaking it', async () => {
        // The SDK's `rejectSession` fires 'disconnect' synchronously and
        // leaves the transport open; the disconnect listener forgets the
        // connector before any lookup-based teardown can find it.
        const { handler, onProposal } = await setup()
        const pairingId = await handler.pair(V1_URI)
        const connector = lastConnector()
        connector.emit('session_request', null, handshake(4160))
        await flush()

        await onProposal.mock.calls[0][0].reject('nope')

        expect(connector.rejectSession).toHaveBeenCalledWith({
            message: 'nope',
        })
        expect(connector.transportClose).toHaveBeenCalledTimes(1)
        expect(connector.listeners.size).toBe(0)
        expect(getConnector(pairingId)).toBeUndefined()
    })

    it('closes the pairing socket after rejecting a handshake for another network', async () => {
        const { handler, onProposal } = await setup()
        const pairingId = await handler.pair(V1_URI)
        const connector = lastConnector()

        connector.emit('session_request', null, handshake(416_002))
        await flush()

        expect(onProposal).not.toHaveBeenCalled()
        expect(connector.transportClose).toHaveBeenCalledTimes(1)
        expect(connector.listeners.size).toBe(0)
        expect(getConnector(pairingId)).toBeUndefined()
    })

    it('builds one connector per session when restore runs concurrently', async () => {
        keys.set('c1', 'restored-key')
        const { handler } = await setup([SEEDED])

        await Promise.all([handler.restore(), handler.restore()])

        expect(wc.FakeConnector.instances).toHaveLength(1)
        expect(getConnector('c1') as unknown).toBe(
            wc.FakeConnector.instances[0],
        )
    })

    it('re-initialising without a teardown replaces the sweep instead of stacking it', async () => {
        const handler = createWalletConnectV1Handler({
            chainId: 'algorand',
            getNetworkId: testGetNetworkId,
            sessionKeys,
        })
        const context: ConnectionHandlerContext = {
            store: memoryStore(),
            onProposal: vi.fn(),
            onMessage: vi.fn(),
            onDisconnected: vi.fn(),
            onError: vi.fn(),
        }

        await handler.initialize(context)
        await handler.initialize(context)
        await handler.teardown()

        const unsubscribes = appLifecycle.addChangeListener.mock.results
        expect(unsubscribes).toHaveLength(2)
        for (const unsubscribe of unsubscribes) {
            expect(unsubscribe.value).toHaveBeenCalledTimes(1)
        }
    })

    it('marks a revived session active again', async () => {
        // Settings renders `status` as the Connected badge; a session that
        // was inactive on the last boot and has a socket now must say so.
        keys.set('c1', 'restored-key')
        const { handler, records } = await setup([
            { ...SEEDED, status: 'inactive' },
        ])

        const restored = await handler.restore()

        expect(restored[0].status).toBe('active')
        expect((await records())[0].status).toBe('active')
    })

    it('whitelists the requested permissions against the methods the wallet supports', async () => {
        const { handler, onProposal, records } = await setup()
        await handler.pair(V1_URI)

        lastConnector().emit('session_request', null, {
            id: 42,
            params: [
                {
                    peerMeta: { name: 'Tinyman' },
                    chainId: 4160,
                    permissions: ['algo_signTxn', 'eth_sendTransaction', 7],
                },
            ],
        })
        await flush()

        const proposal = onProposal.mock.calls[0][0]
        expect(proposal.requested.methods).toEqual(['algo_signTxn'])
        await proposal.approve(['AAAA'])
        expect((await records())[0].metadata?.permissions).toEqual([
            'algo_signTxn',
        ])
    })

    it('closes a pending pairing on teardown, so a late handshake proposes nothing', async () => {
        const first = await setup()
        await first.handler.pair(V1_URI, {
            origin: { source: 'external-browser', browserName: 'safari' },
        })
        const pending = lastConnector()
        await first.handler.teardown()

        expect(pending.transportClose).toHaveBeenCalledTimes(1)
        expect(pending.listeners.size).toBe(0)
        pending.emit('session_request', null, handshake(4160))
        await flush()
        expect(first.onProposal).not.toHaveBeenCalled()
    })

    it('keeps a stored origin when the same client re-pairs without one', async () => {
        const origin: ConnectionOrigin = {
            source: 'external-browser',
            browserName: 'safari',
        }
        const { handler, onProposal, records } = await setup()
        await handler.pair(V1_URI, { origin })
        lastConnector().emit('session_request', null, handshake(4160))
        await flush()
        await onProposal.mock.calls[0][0].approve(['AAAA'])

        // The fake hands out the same clientId, so this is a re-approval of
        // the stored record rather than a second session.
        await handler.pair(V1_URI)
        lastConnector().emit('session_request', null, handshake(4160, 43))
        await flush()
        const connection = await onProposal.mock.calls[1][0].approve(['AAAA'])

        expect(connection.origin).toEqual(origin)
        expect((await records())[0].origin).toEqual(origin)
    })

    // The bridge can hand a fresh subscription a request the wallet already
    // answered; shown again, the user signs or dismisses into a dApp that has
    // moved on.
    describe('replayed call requests', () => {
        // Pera Connect's id shape: `Date.now() * 1000` plus a random suffix.
        const SENT_AT_MS = 1_728_000_000_000
        const REQUEST_ID = SENT_AT_MS * 1000 + 123
        const frame = { id: REQUEST_ID, params: [[{ txn: 'dHhu' }]] }

        const memoryPersistence = () => {
            const entries = new Map<string, string>()
            return {
                entries,
                getItem: (key: string) => entries.get(key) ?? null,
                setItem: (key: string, value: string) =>
                    void entries.set(key, value),
                removeItem: (key: string) => void entries.delete(key),
            }
        }

        const freshLedger = () => {
            const persistence = memoryPersistence()
            return createStorageAnsweredRequests(() => persistence)
        }

        const restoredWith = async (
            answeredRequests: WalletConnectV1AnsweredRequests,
        ) => {
            keys.set('c1', 'restored-key')
            const harness = await setup([SEEDED], { answeredRequests })
            await harness.handler.restore()
            const connector = lastConnector()
            return { ...harness, connector }
        }

        const respondTo = async (message: RawInboundMessage) => {
            await asRequest(message).respond({
                type: 'sign-transactions',
                signed: ['c2ln'],
            })
        }

        it('drops a redelivery of a request it already answered', async () => {
            const { connector, onMessage } = await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, frame)
            await flush()
            await respondTo(onMessage.mock.calls[0][0])

            connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(1)
            expect(connector.approveRequest).toHaveBeenCalledTimes(1)
            expect(connector.rejectRequest).not.toHaveBeenCalled()
        })

        it('drops the redelivery when it lands on a recreated socket', async () => {
            const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
            const { handler, connector, onMessage } =
                await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, frame)
            await flush()
            await respondTo(onMessage.mock.calls[0][0])

            connector._transport.connected = false
            handler.reconnect()
            const fresh = lastConnector()
            expect(fresh).not.toBe(connector)
            fresh.emit('algo_signTxn', null, frame)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(1)
            expect(error).not.toHaveBeenCalled()
            error.mockRestore()
        })

        it('drops the redelivery after an app restart', async () => {
            const persistence = memoryPersistence()
            const before = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            before.connector.emit('algo_signTxn', null, frame)
            await flush()
            await respondTo(before.onMessage.mock.calls[0][0])

            const after = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            after.connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(after.onMessage).not.toHaveBeenCalled()
            expect(after.connector.rejectRequest).not.toHaveBeenCalled()
        })

        it('treats a request the user declined as answered', async () => {
            const { connector, onMessage } = await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, frame)
            await flush()
            await asRequest(onMessage.mock.calls[0][0]).reject(
                new Error('User rejected'),
            )

            connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(1)
            expect(connector.rejectRequest).toHaveBeenCalledTimes(1)
        })

        it('drops a duplicate of a request still waiting for the user, without reporting it', async () => {
            const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
            const { connector, onMessage } = await restoredWith(freshLedger())

            connector.emit('algo_signTxn', null, frame)
            connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(1)
            expect(error).not.toHaveBeenCalled()
            error.mockRestore()
        })

        it('shows a redelivery again when the decline never reached the dApp', async () => {
            // The dApp is still waiting on that id, so the redelivery is its
            // only way to get an answer.
            const { connector, onMessage } = await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, frame)
            await flush()
            connector._transport.connected = false
            connector.peerId = ''
            await expect(
                asRequest(onMessage.mock.calls[0][0]).reject(
                    new Error('User rejected'),
                ),
            ).rejects.toThrow()

            connector._transport.connected = true
            connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(2)
        })

        it('delivers a reused id that carries no send time', async () => {
            // A dApp counting ids from 1 reuses them across requests; only a
            // send-time id is unique for the life of a session.
            const reused = { id: 7, params: [[{ txn: 'dHhu' }]] }
            const { connector, onMessage } = await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, reused)
            await flush()
            await respondTo(onMessage.mock.calls[0][0])

            connector.emit('algo_signTxn', null, reused)
            await flush()

            expect(onMessage).toHaveBeenCalledTimes(2)
        })

        it.each([
            [
                'approval',
                (handler: WalletConnectV1Handler) =>
                    handler.deliverApprove('c1', REQUEST_ID, ['c2ln']),
            ],
            [
                'rejection',
                (handler: WalletConnectV1Handler) =>
                    handler.deliverReject(
                        'c1',
                        REQUEST_ID,
                        new Error('declined'),
                    ),
            ],
        ])(
            'records an answer delivered after an app kill (%s)',
            async (_label, answer) => {
                const { handler, connector, onMessage } =
                    await restoredWith(freshLedger())

                await answer(handler)
                connector.emit('algo_signTxn', null, frame)
                await flush()

                expect(onMessage).not.toHaveBeenCalled()
            },
        )

        it('forgets the answered ids of a malformed record it drops', async () => {
            const persistence = memoryPersistence()
            persistence.setItem('wc1-answered:c1', JSON.stringify(['1']))
            const malformed = {
                ...SEEDED,
                metadata: { ...SEEDED.metadata, bridge: undefined },
            } as unknown as Connection
            const { handler } = await setup([malformed], {
                answeredRequests: createStorageAnsweredRequests(
                    () => persistence,
                ),
            })

            await handler.restore()

            expect(persistence.entries.size).toBe(0)
        })

        it('still delivers a request that was never answered before a restart', async () => {
            // Recorded only once answered, so a request lost to an app kill
            // mid-review comes back rather than being dropped as a repeat.
            const persistence = memoryPersistence()
            const before = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            before.connector.emit('algo_signTxn', null, frame)
            await flush()

            const after = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            after.connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(after.onMessage).toHaveBeenCalledTimes(1)
        })

        it('does not record an answer that never reached the dApp', async () => {
            const persistence = memoryPersistence()
            const { connector, onMessage } = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            connector.emit('algo_signTxn', null, frame)
            await flush()
            connector._transport.connected = false
            connector.peerId = ''

            await expect(
                respondTo(onMessage.mock.calls[0][0]),
            ).rejects.toThrow()

            expect(persistence.entries.size).toBe(0)
        })

        it('forgets the answered ids when the session is disconnected', async () => {
            const persistence = memoryPersistence()
            const { handler, connector, onMessage } = await restoredWith(
                createStorageAnsweredRequests(() => persistence),
            )
            connector.emit('algo_signTxn', null, frame)
            await flush()
            await respondTo(onMessage.mock.calls[0][0])
            expect(persistence.entries.size).toBe(1)

            await handler.disconnect('c1')

            expect(persistence.entries.size).toBe(0)
        })

        it('logs a dropped replay at info with how old the request is, and reports nothing', async () => {
            const info = vi.spyOn(logger, 'info').mockImplementation(() => {})
            const error = vi.spyOn(logger, 'error').mockImplementation(() => {})
            const { connector, onMessage } = await restoredWith(freshLedger())
            connector.emit('algo_signTxn', null, frame)
            await flush()
            await respondTo(onMessage.mock.calls[0][0])
            const now = vi
                .spyOn(Date, 'now')
                .mockReturnValue(SENT_AT_MS + 90_000)

            connector.emit('algo_signTxn', null, frame)
            await flush()

            expect(info).toHaveBeenCalledWith(
                '[WC v1] dropped a replayed sign request',
                expect.objectContaining({
                    clientId: 'c1',
                    requestId: REQUEST_ID,
                    method: 'algo_signTxn',
                    replayOf: 'answered',
                    ageMs: 90_000,
                }),
            )
            expect(error).not.toHaveBeenCalled()
            now.mockRestore()
            info.mockRestore()
            error.mockRestore()
        })
    })
})
