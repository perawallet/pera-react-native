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
    beforeEach,
    describe,
    expect,
    it,
    onTestFinished,
    vi,
    type Mock,
} from 'vitest'
import { MemoryKeyValueStorage } from '@perawallet/wallet-extension-platform/test-utils'
import { memoryStore } from '@perawallet/wallet-core-connections/testing'
import {
    createConnectionRegistry,
    type ConnectionErrorScope,
    type ConnectionHandlerContext,
    type ConnectionProposal,
    type InboundMessage,
    type RawInboundMessage,
    type WalletOperationResult,
} from '@perawallet/wallet-core-connections'
import type {
    Connection,
    ConnectionOrigin,
} from '@perawallet/wallet-extension-connections'
import { ONE_DAY } from '@perawallet/wallet-core-config'
import { logger } from '@perawallet/wallet-core-shared'
import type {
    WalletKitEvent,
    WalletKitFactory,
    WalletKitSession,
    WalletKitSessionProposal,
} from '../client'
import {
    isWalletConnectV2Connection,
    WALLET_CONNECT_V2_KIND,
} from '../connection'
import { dappRequestAdapterFor } from '../../shared/chainSupport'
import {
    IDLE_END_TIMEOUT_MS,
    IDLE_SESSION_TIMEOUT_MS,
} from '../../shared/idleSession'
import {
    WalletConnectError,
    WalletConnectInvalidNetworkError,
    WalletConnectRequestExpiredError,
    WalletConnectUnselectedNetworkError,
    WalletConnectUnsupportedChainsError,
} from '../../shared/errors'
import { createWalletConnectV2Handler } from '../handler'
import {
    ADDRESS,
    createFakeWalletKit,
    flush,
    MAINNET_CHAIN_ID,
    makeProposal,
    makeRequest,
    makeSession,
    OTHER_ADDRESS,
    OTHER_TOPIC,
    PAIRING_TOPIC,
    PROPOSAL_ID,
    REQUEST_ID,
    SYM_KEY,
    TESTNET_CHAIN_ID,
    TOPIC,
    TXN_GROUP,
    V1_URI,
    V2_URI,
    type FakeWalletKit,
    type RequestOverrides,
} from './fakeWalletKit'

// Same stand-in as the v1 handler spec: the connections barrel reaches the
// provider, whose keystore migration ledger imports react-native-mmkv at
// module scope and has no JS fallback under jsdom.
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
        appLifecycle: {
            getCurrentState: () => 'active',
            addChangeListener: () => () => {},
        },
        deviceInfo: { getDevicePlatform: () => 'android' },
    }),
}))

const PROJECT_ID = 'a-reown-project-id'
const NEXT_PROPOSAL_ID = 1702
const SIGN_DATA_PARAMS = {
    data: 'dGVzdA==',
    signer: ADDRESS,
    domain: 'dapp.example',
    authenticationData: 'YXV0aA==',
}
const ORIGIN: ConnectionOrigin = {
    source: 'external-browser',
    browserName: 'safari',
}

/** Everything the handler binds; asserted exhaustively in both directions. */
// Exact: `session_authenticate` must stay OFF this list. Sign-client drops a
// dApp's fallback `wc_sessionPropose` as soon as the wallet has a listener
// for it, so binding one would turn a working pairing into a refusal.
const EXPECTED_BOUND_EVENTS: WalletKitEvent[] = [
    'proposal_expire',
    'session_delete',
    'session_proposal',
    'session_request',
    'session_request_expire',
]

/** A second proposal on the same pairing, which needs an id of its own. */
const makeNextProposal = (): WalletKitSessionProposal => {
    const base = makeProposal()
    return {
        ...base,
        id: NEXT_PROPOSAL_ID,
        params: { ...base.params, id: NEXT_PROPOSAL_ID },
    }
}

const makeContext = (store = memoryStore()) => ({
    store,
    onProposal: vi.fn<ConnectionHandlerContext['onProposal']>(),
    onMessage: vi.fn<ConnectionHandlerContext['onMessage']>(),
    onDisconnected: vi.fn<ConnectionHandlerContext['onDisconnected']>(),
    onRequestExpired: vi.fn<ConnectionHandlerContext['onRequestExpired']>(),
    onRequestWithdrawn: vi.fn(),
    onError: vi.fn<ConnectionHandlerContext['onError']>(),
})

const makeHandler = (
    overrides: {
        projectId?: string
        walletKit?: FakeWalletKit
        createWalletKit?: Mock<WalletKitFactory>
        startWhen?: () => Promise<void>
        getNetworkId?: () => string
        keyValueStorage?: MemoryKeyValueStorage
        shouldRevokeForAccountRemoval?: (
            connection: Pick<Connection, 'accounts' | 'createdAt'>,
        ) => boolean
    } = {},
) => {
    const walletKit = overrides.walletKit ?? createFakeWalletKit()
    const createWalletKit =
        overrides.createWalletKit ??
        vi.fn<WalletKitFactory>(async () => walletKit)
    const keyValueStorage =
        overrides.keyValueStorage ?? new MemoryKeyValueStorage()
    const handler = createWalletConnectV2Handler({
        getNetworkId: overrides.getNetworkId ?? (() => 'mainnet'),
        isDappConnectEnabled: () => true,
        projectId: overrides.projectId ?? PROJECT_ID,
        keyValueStorage,
        createWalletKit,
        startWhen: overrides.startWhen,
        shouldRevokeForAccountRemoval: overrides.shouldRevokeForAccountRemoval,
    })
    return { handler, walletKit, createWalletKit, keyValueStorage }
}

const storedV2Record = (overrides: Partial<Connection> = {}): Connection => ({
    id: TOPIC,
    kind: WALLET_CONNECT_V2_KIND,
    name: 'Stored dApp',
    peer: { name: 'Stored dApp' },
    accounts: [ADDRESS],
    status: 'active',
    createdAt: 1_700_000_000_000,
    lastActiveAt: Date.now(),
    metadata: {
        topic: TOPIC,
        chains: [MAINNET_CHAIN_ID],
        methods: ['algo_signTxn'],
        expiry: 1_700_000_900,
    },
    ...overrides,
})

beforeEach(() => {
    vi.restoreAllMocks()
})

describe('initialize', () => {
    it('binds every WalletKit event and writes no record', async () => {
        // A live session, or "writes no record" passes on an empty relay
        // without proving initialize stayed out of the store.
        const { handler, walletKit, createWalletKit } = makeHandler({
            walletKit: createFakeWalletKit({ [TOPIC]: makeSession() }),
        })
        const context = makeContext()

        await handler.initialize(context)

        expect(createWalletKit).toHaveBeenCalledWith({
            projectId: PROJECT_ID,
            storage: expect.anything(),
        })
        expect(walletKit.boundEvents()).toEqual(EXPECTED_BOUND_EVENTS)
        // The registry calls restore() next and reconciles from it; a record
        // written here would be one restore() has not claimed.
        expect(await context.store.list()).toEqual([])
    })

    it('routes a peer hang-up to onDisconnected', async () => {
        const { handler, walletKit } = makeHandler()
        const context = makeContext()
        await handler.initialize(context)

        walletKit.emit('session_delete', { id: 1, topic: TOPIC })

        expect(context.onDisconnected).toHaveBeenCalledWith(TOPIC)
    })

    // Not reported: an unscoped error reaches the app's toast, and an
    // unconfigured build would show one on every launch.
    it('logs, and neither throws nor reports, when the project id is empty', async () => {
        const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const { handler, createWalletKit } = makeHandler({ projectId: '' })
        const context = makeContext()

        await expect(handler.initialize(context)).resolves.toBeUndefined()

        expect(createWalletKit).not.toHaveBeenCalled()
        expect(context.onError).not.toHaveBeenCalled()
        expect(warn).toHaveBeenCalledTimes(1)
    })

    it('refuses to pair while unavailable, so the user hears about it when it matters', async () => {
        vi.spyOn(logger, 'warn').mockImplementation(() => {})
        const { handler } = makeHandler({ projectId: '' })
        await handler.initialize(makeContext())

        await expect(handler.pair(V2_URI)).rejects.toThrow(/unavailable/)
    })

    it('claims no connections at all when v2 is unavailable', async () => {
        const { handler } = makeHandler({ projectId: '' })
        await handler.initialize(makeContext(memoryStore([storedV2Record()])))

        expect(await handler.restore()).toEqual([])
    })
})

describe('deferred start', () => {
    const gate = () => {
        let open: () => void = () => undefined
        const promise = new Promise<void>(resolve => {
            open = resolve
        })
        return { startWhen: () => promise, open }
    }

    it('starts no client until startWhen resolves, keeping the stored sessions meanwhile', async () => {
        const { startWhen, open } = gate()
        const { handler, createWalletKit } = makeHandler({
            walletKit: createFakeWalletKit({ [TOPIC]: makeSession() }),
            startWhen,
        })
        const store = memoryStore([storedV2Record()])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)

        await registry.initialize()

        expect(createWalletKit).not.toHaveBeenCalled()
        expect((await store.list()).map(({ id }) => id)).toEqual([TOPIC])

        open()
        await flush()

        expect(createWalletKit).toHaveBeenCalledTimes(1)
        expect((await store.list()).map(({ id }) => id)).toEqual([TOPIC])
    })

    it('prunes a stored session WalletKit no longer holds once it starts', async () => {
        const { startWhen, open } = gate()
        const { handler } = makeHandler({
            walletKit: createFakeWalletKit({
                [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
            }),
            startWhen,
        })
        const store = memoryStore([storedV2Record()])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)
        await registry.initialize()

        open()
        await flush()

        expect((await store.list()).map(({ id }) => id)).toEqual([OTHER_TOPIC])
    })

    it('ends an idle session only after the gate opens', async () => {
        const { startWhen, open } = gate()
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler, createWalletKit } = makeHandler({
            walletKit,
            startWhen,
        })
        const store = memoryStore([
            storedV2Record({
                lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
            }),
        ])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)

        await registry.initialize()

        expect(createWalletKit).not.toHaveBeenCalled()
        expect((await store.list()).map(({ id }) => id)).toEqual([TOPIC])

        open()
        await flush()

        expect(await store.list()).toEqual([])
        expect(walletKit.disconnectSession).toHaveBeenCalledWith({
            topic: TOPIC,
            reason: expect.objectContaining({ code: 6000 }),
        })
    })

    it('retries a pending revocation after unlock even with no stored sessions', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockRejectedValueOnce(new Error('offline'))
        const keyValueStorage = new MemoryKeyValueStorage()
        const store = memoryStore([storedV2Record()])
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(makeContext(store))
        await first.handler.disconnect(TOPIC)
        await first.handler.teardown()

        const { startWhen, open } = gate()
        const { handler, createWalletKit } = makeHandler({
            walletKit,
            keyValueStorage,
            startWhen,
        })
        await handler.initialize(makeContext(store))
        expect(createWalletKit).not.toHaveBeenCalled()
        expect(await store.list()).toEqual([])

        open()
        await flush()

        expect(createWalletKit).toHaveBeenCalledOnce()
        expect(walletKit.disconnectSession).toHaveBeenCalledTimes(2)
        expect(walletKit.getActiveSessions()).not.toHaveProperty(TOPIC)
        expect(await store.list()).toEqual([])
        expect(
            keyValueStorage.getItem('wallet-connect-v2:revoked-topics'),
        ).toBeNull()
        await handler.teardown()
    })

    it.each([true, false])(
        'does not restore a session for a removed account (locally cached: %s)',
        async isLocallyCached => {
            const kept = makeSession({
                topic: OTHER_TOPIC,
                namespaces: {
                    algorand: {
                        accounts: [`${MAINNET_CHAIN_ID}:${OTHER_ADDRESS}`],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            })
            const walletKit = createFakeWalletKit({
                [TOPIC]: makeSession(),
                [OTHER_TOPIC]: kept,
            })
            walletKit.disconnectSession.mockRejectedValue(new Error('offline'))
            const { startWhen, open } = gate()
            const { handler, createWalletKit } = makeHandler({
                walletKit,
                startWhen,
                shouldRevokeForAccountRemoval: ({ accounts }) =>
                    accounts.includes(ADDRESS),
            })
            const keptRecord = storedV2Record({
                id: OTHER_TOPIC,
                accounts: [OTHER_ADDRESS],
            })
            const store = memoryStore(
                isLocallyCached ? [storedV2Record(), keptRecord] : [keptRecord],
            )
            const registry = createConnectionRegistry({ store })
            registry.register(handler)

            await registry.initialize()

            expect(createWalletKit).not.toHaveBeenCalled()
            expect((await store.list()).map(({ id }) => id)).toEqual([
                OTHER_TOPIC,
            ])

            open()
            await flush()

            expect(walletKit.disconnectSession).toHaveBeenCalledWith(
                expect.objectContaining({ topic: TOPIC }),
            )
            expect((await store.list()).map(({ id }) => id)).toEqual([
                OTHER_TOPIC,
            ])

            expect((await handler.restore()).map(({ id }) => id)).toEqual([
                OTHER_TOPIC,
            ])
            await registry.teardown()
        },
    )

    it.each([true, false])(
        'revokes old sessions after re-adding the account (locally cached: %s)',
        async isLocallyCached => {
            const walletKit = createFakeWalletKit({
                [TOPIC]: makeSession(),
                [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
            })
            const { startWhen, open } = gate()
            const { handler, createWalletKit } = makeHandler({
                walletKit,
                startWhen,
                shouldRevokeForAccountRemoval: ({ createdAt }) =>
                    createdAt <= 10,
            })
            const old = storedV2Record({ createdAt: 1 })
            const fresh = storedV2Record({ id: OTHER_TOPIC, createdAt: 11 })
            const store = memoryStore(isLocallyCached ? [old, fresh] : [fresh])
            const registry = createConnectionRegistry({ store })
            registry.register(handler)

            await registry.initialize()
            expect((await store.list()).map(({ id }) => id)).toEqual([
                OTHER_TOPIC,
            ])
            expect(createWalletKit).not.toHaveBeenCalled()

            open()
            await flush()

            expect(walletKit.disconnectSession).toHaveBeenCalledWith(
                expect.objectContaining({ topic: TOPIC }),
            )
            expect((await store.list()).map(({ id }) => id)).toEqual([
                OTHER_TOPIC,
            ])
            await registry.teardown()
        },
    )

    it('honors disconnects completed while the boot retry is pending', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession(),
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        const keyValueStorage = new MemoryKeyValueStorage()
        const store = memoryStore([
            storedV2Record(),
            storedV2Record({ id: OTHER_TOPIC }),
        ])
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(makeContext(store))
        walletKit.disconnectSession.mockRejectedValueOnce(new Error('offline'))
        await first.handler.disconnect(TOPIC)
        await first.handler.teardown()

        const retry = gate()
        walletKit.disconnectSession.mockImplementationOnce(retry.startWhen)
        walletKit.disconnectSession.mockRejectedValueOnce(new Error('offline'))
        const { handler } = makeHandler({
            walletKit,
            keyValueStorage,
            startWhen: async () => undefined,
        })
        await handler.initialize(makeContext(store))
        await flush()
        expect(walletKit.disconnectSession).toHaveBeenCalledTimes(2)

        await handler.disconnect(OTHER_TOPIC)
        retry.open()
        await flush()

        expect(await store.list()).toEqual([])
        await handler.teardown()
    })

    it('loads nothing at boot without v2 sessions, and starts on the first pairing', async () => {
        const { handler, createWalletKit, walletKit } = makeHandler({
            startWhen: async () => undefined,
        })
        await handler.initialize(makeContext())
        await flush()

        expect(createWalletKit).not.toHaveBeenCalled()

        await expect(uriPairing(handler).pair(V2_URI)).resolves.toBe(
            PAIRING_TOPIC,
        )
        expect(createWalletKit).toHaveBeenCalledTimes(1)
        expect(walletKit.pair).toHaveBeenCalledWith({ uri: V2_URI })
    })

    it('does not hold a pairing behind startWhen', async () => {
        const { startWhen } = gate()
        const { handler, createWalletKit } = makeHandler({ startWhen })
        await handler.initialize(makeContext())

        await expect(uriPairing(handler).pair(V2_URI)).resolves.toBe(
            PAIRING_TOPIC,
        )
        expect(createWalletKit).toHaveBeenCalledTimes(1)
    })

    it('ends a session with the peer when it is disconnected before the start', async () => {
        const { startWhen } = gate()
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit, startWhen })
        const store = memoryStore([storedV2Record()])
        await handler.initialize(makeContext(store))

        await handler.disconnect(TOPIC)

        expect(walletKit.disconnectSession).toHaveBeenCalledWith(
            expect.objectContaining({ topic: TOPIC }),
        )
        expect(await store.list()).toEqual([])
    })

    it('keeps a session approved while the boot reconcile waits on the relay', async () => {
        const walletKit = createFakeWalletKit({
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        const { startWhen: idleEnded, open: endIdle } = gate()
        walletKit.disconnectSession.mockImplementationOnce(idleEnded)
        const { handler } = makeHandler({
            walletKit,
            startWhen: async () => undefined,
        })
        const store = memoryStore([
            storedV2Record({
                id: OTHER_TOPIC,
                lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
            }),
        ])
        const context = makeContext(store)
        await handler.initialize(context)
        await flush()

        walletKit.emit('session_proposal', makeProposal())
        await flush()
        await context.onProposal.mock.calls[0][0].approve([ADDRESS])
        endIdle()
        await flush()

        expect((await store.list()).map(({ id }) => id)).toEqual([TOPIC])
    })

    it('starts a client of its own after a remount overtakes the first start', async () => {
        const landings: ((walletKit: FakeWalletKit) => void)[] = []
        const createWalletKit = vi.fn<WalletKitFactory>(
            () => new Promise(resolve => landings.push(resolve)),
        )
        const first = createFakeWalletKit({ [TOPIC]: makeSession() })
        const second = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({
            createWalletKit,
            startWhen: async () => undefined,
        })
        const context = makeContext(memoryStore([storedV2Record()]))
        await handler.initialize(context)
        await flush()

        await handler.teardown()
        await handler.initialize(context)
        await flush()
        // Two clients on one relay would double every inbound frame.
        expect(createWalletKit).toHaveBeenCalledTimes(1)

        landings[0](first)
        await flush()
        expect(first.transportClose).toHaveBeenCalledTimes(1)
        landings[1](second)
        await flush()

        expect(second.boundEvents()).toEqual(EXPECTED_BOUND_EVENTS)
        expect((await handler.restore()).map(({ id }) => id)).toEqual([TOPIC])
    })

    it('closes a client that lands after teardown', async () => {
        let land: (walletKit: FakeWalletKit) => void = () => undefined
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({
            walletKit,
            startWhen: async () => undefined,
            createWalletKit: vi.fn<WalletKitFactory>(
                () =>
                    new Promise(resolve => {
                        land = resolve
                    }),
            ),
        })
        await handler.initialize(makeContext(memoryStore([storedV2Record()])))
        await flush()

        await handler.teardown()
        land(walletKit)
        await flush()

        expect(walletKit.transportClose).toHaveBeenCalledTimes(1)
        expect(await handler.restore()).toEqual([])
    })
})

describe('restore', () => {
    it('maps an active session to a well-formed record keyed by topic', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        const [record, ...rest] = await handler.restore()

        expect(rest).toEqual([])
        expect(record.id).toBe(TOPIC)
        expect(isWalletConnectV2Connection(record)).toBe(true)
        expect(record).toMatchObject({
            kind: WALLET_CONNECT_V2_KIND,
            name: 'Test dApp',
            peer: {
                name: 'Test dApp',
                url: 'https://dapp.example',
                description: 'A dApp',
                icons: ['https://dapp.example/icon.png'],
            },
            accounts: [ADDRESS],
            status: 'active',
            metadata: {
                topic: TOPIC,
                chains: [MAINNET_CHAIN_ID],
                methods: ['algo_signTxn'],
                expiry: 1_800_000_000,
            },
        })
    })

    it('reports timestamps in milliseconds while the expiry stays in seconds', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())
        const before = Date.now()

        const [record] = await handler.restore()

        expect(record.createdAt).toBeGreaterThanOrEqual(before)
        expect(record.lastActiveAt).toBeGreaterThanOrEqual(before)
        // Seconds, as the metadata type documents; a ms value here would put
        // every session ~55 millennia into the future.
        expect(record.metadata.expiry).toBe(1_800_000_000)
    })

    it('carries origin and createdAt from the stored record of the same id', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        const stored = storedV2Record({
            origin: { source: 'external-browser', browserName: 'safari' },
        })
        await handler.initialize(makeContext(memoryStore([stored])))

        const [record] = await handler.restore()

        expect(record.origin).toEqual({
            source: 'external-browser',
            browserName: 'safari',
        })
        expect(record.createdAt).toBe(stored.createdAt)
        expect(record.lastActiveAt).toBe(stored.lastActiveAt)
    })

    it('ends a session idle past the timeout and leaves it out of the restore', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession(),
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        const { handler } = makeHandler({ walletKit })
        const idle = storedV2Record({
            lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
        })
        const recent = storedV2Record({
            id: OTHER_TOPIC,
            lastActiveAt: Date.now() - 10 * ONE_DAY,
            metadata: { ...idle.metadata, topic: OTHER_TOPIC },
        })
        await handler.initialize(makeContext(memoryStore([idle, recent])))

        const restored = await handler.restore()
        await flush()

        expect(restored.map(({ id }) => id)).toEqual([OTHER_TOPIC])
        expect(walletKit.disconnectSession).toHaveBeenCalledTimes(1)
        expect(walletKit.disconnectSession).toHaveBeenCalledWith({
            topic: TOPIC,
            reason: expect.objectContaining({ code: 6000 }),
        })
    })

    it('keeps an idle session the relay refused, with its stored dates, so the next launch retries', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockRejectedValue(new Error('relay down'))
        const { handler } = makeHandler({ walletKit })
        const idle = storedV2Record({
            lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
        })
        await handler.initialize(makeContext(memoryStore([idle])))

        const restored = await handler.restore()

        expect(restored).toHaveLength(1)
        expect(restored[0]).toMatchObject({
            id: TOPIC,
            createdAt: idle.createdAt,
            lastActiveAt: idle.lastActiveAt,
        })
    })

    it('stops waiting on a relay that never answers and keeps the session', async () => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
        onTestFinished(() => {
            vi.useRealTimers()
        })
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockReturnValue(new Promise(() => {}))
        const { handler } = makeHandler({ walletKit })
        const idle = storedV2Record({
            lastActiveAt: Date.now() - IDLE_SESSION_TIMEOUT_MS - 1,
        })
        await handler.initialize(makeContext(memoryStore([idle])))

        const restoring = handler.restore()
        await vi.advanceTimersByTimeAsync(IDLE_END_TIMEOUT_MS)

        expect((await restoring).map(({ id }) => id)).toEqual([TOPIC])
    })

    it('strips the CAIP-10 prefix off every approved account', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        accounts: [
                            `${MAINNET_CHAIN_ID}:${ADDRESS}`,
                            `${MAINNET_CHAIN_ID}:${OTHER_ADDRESS}`,
                        ],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        const [record] = await handler.restore()

        expect(record.accounts).toEqual([ADDRESS, OTHER_ADDRESS])
    })

    it('derives the chains from the accounts when the namespace omits them', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    algorand: {
                        accounts: [`${MAINNET_CHAIN_ID}:${ADDRESS}`],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        const [record] = await handler.restore()

        expect(record.metadata.chains).toEqual([MAINNET_CHAIN_ID])
    })

    it('derives the chains from the accounts when the namespace declares none', async () => {
        // An empty array is representable and defeats `??`: left as `[]` the
        // record matches no network at all, so `scopesFor` reports none.
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    algorand: {
                        chains: [],
                        accounts: [`${MAINNET_CHAIN_ID}:${ADDRESS}`],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        const [record] = await handler.restore()

        expect(record.metadata.chains).toEqual([MAINNET_CHAIN_ID])
        expect(
            handler.matchesChainScope(record, algorandScope('mainnet')),
        ).toBe(true)
    })

    it('drops a foreign-namespace account listed under algorand', async () => {
        // The namespace key does not constrain its members, and `accounts` is
        // what gates signing.
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        accounts: [
                            'eip155:1:0xdeadbeef',
                            `${MAINNET_CHAIN_ID}:${ADDRESS}`,
                        ],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        const [record] = await handler.restore()

        expect(record.accounts).toEqual([ADDRESS])
    })

    it('omits a session with no algorand namespace', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    eip155: {
                        accounts: ['eip155:1:0xabc'],
                        methods: ['eth_sign'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        expect(await handler.restore()).toEqual([])
    })

    it('omits a session whose approved accounts are all unparsable', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession({
                namespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        accounts: [MAINNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        expect(await handler.restore()).toEqual([])
    })
})

describe('reconciliation through the registry', () => {
    it('removes a stored v2 record WalletKit no longer holds', async () => {
        const walletKit = createFakeWalletKit({
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        const { handler } = makeHandler({ walletKit })
        const store = memoryStore([storedV2Record()])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)

        await registry.initialize()

        const remaining = await store.list()
        expect(remaining.map(({ id }) => id)).toEqual([OTHER_TOPIC])
    })

    it('leaves another kind alone while pruning its own', async () => {
        const { handler } = makeHandler()
        const v1Record: Connection = {
            ...storedV2Record({ id: 'v1-connection' }),
            kind: 'walletconnect-v1',
        }
        const store = memoryStore([storedV2Record(), v1Record])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)

        await registry.initialize()

        expect((await store.list()).map(({ id }) => id)).toEqual([
            'v1-connection',
        ])
    })
})

describe('teardown', () => {
    it('unbinds every event and closes the relay transport', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())

        await handler.teardown()

        expect(walletKit.boundEvents()).toEqual([])
        expect(walletKit.transportClose).toHaveBeenCalledTimes(1)
    })

    it('stops the heartbeat, so the orphaned core cannot write over the next client', async () => {
        // `transportClose` leaves the 5 s heartbeat running, and the expirer it
        // drives persists into the same `wc2:` namespace the client built by
        // the post-wipe reboot owns; each cycle also leaks one interval.
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())

        await handler.teardown()

        expect(walletKit.heartbeatStop).toHaveBeenCalledTimes(1)
    })

    it('survives a transport that refuses to close', async () => {
        const walletKit = createFakeWalletKit()
        walletKit.transportClose.mockRejectedValue(new Error('socket stuck'))
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())

        await expect(handler.teardown()).resolves.toBeUndefined()
        expect(walletKit.heartbeatStop).toHaveBeenCalledTimes(1)
    })

    it('drops the client, so a torn-down handler claims nothing', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())
        expect((await handler.restore()).map(({ id }) => id)).toEqual([TOPIC])

        await handler.teardown()

        expect(await handler.restore()).toEqual([])
    })

    it('rebuilds the client on the next initialize', async () => {
        const first = createFakeWalletKit()
        const second = createFakeWalletKit({ [TOPIC]: makeSession() })
        const createWalletKit = vi
            .fn<WalletKitFactory>()
            .mockResolvedValueOnce(first)
            .mockResolvedValueOnce(second)
        const { handler } = makeHandler({ createWalletKit })

        await handler.initialize(makeContext())
        await handler.teardown()
        await handler.initialize(makeContext())

        expect(createWalletKit).toHaveBeenCalledTimes(2)
        expect(second.boundEvents()).toEqual(EXPECTED_BOUND_EVENTS)
        expect((await handler.restore()).map(({ id }) => id)).toEqual([TOPIC])
    })

    it('does nothing when v2 never came up', async () => {
        const { handler, walletKit } = makeHandler({ projectId: '' })
        await handler.initialize(makeContext())

        await expect(handler.teardown()).resolves.toBeUndefined()
        expect(walletKit.transportClose).not.toHaveBeenCalled()
    })

    // The registry `allSettled`s teardown over every handler, including ones
    // whose `initialize` it never reached.
    it('resolves before any initialize', async () => {
        const { handler } = makeHandler()

        await expect(handler.teardown()).resolves.toBeUndefined()
    })

    it('releases the previous client when initialize runs twice', async () => {
        // Otherwise the old client keeps its listeners and its relay socket,
        // and every inbound frame arrives twice.
        const first = createFakeWalletKit()
        const second = createFakeWalletKit()
        const createWalletKit = vi
            .fn<WalletKitFactory>()
            .mockResolvedValueOnce(first)
            .mockResolvedValueOnce(second)
        const { handler } = makeHandler({ createWalletKit })

        await handler.initialize(makeContext())
        await handler.initialize(makeContext())

        expect(first.boundEvents()).toEqual([])
        expect(first.transportClose).toHaveBeenCalledTimes(1)
        expect(second.boundEvents()).toEqual(EXPECTED_BOUND_EVENTS)
    })
})

/**
 * A live session whose peer AND approved account both differ from the stored
 * record, so a message sourced from the session instead of the record fails on
 * either field rather than only on the peer.
 */
const makeDivergentSession = (): WalletKitSession =>
    makeSession({
        namespaces: {
            algorand: {
                chains: [MAINNET_CHAIN_ID],
                accounts: [`${MAINNET_CHAIN_ID}:${OTHER_ADDRESS}`],
                methods: ['algo_signTxn'],
                events: [],
            },
        },
    })

/**
 * A live session and a stored record for it, driven through the handler and a
 * fake context: the raw message is what the registry's validator receives, so
 * these assertions have to see it before validation.
 */
const openSession = async (
    options: {
        walletKit?: FakeWalletKit
        seed?: Connection[]
        shouldRevokeForAccountRemoval?: (connection: Connection) => boolean
    } = {},
) => {
    const walletKit =
        options.walletKit ??
        createFakeWalletKit({ [TOPIC]: makeDivergentSession() })
    const { handler } = makeHandler({
        walletKit,
        shouldRevokeForAccountRemoval: options.shouldRevokeForAccountRemoval,
    })
    const store = memoryStore(options.seed ?? [storedV2Record()])
    const context = makeContext(store)
    await handler.initialize(context)

    const request = async (overrides: RequestOverrides = {}): Promise<void> => {
        walletKit.emit('session_request', makeRequest(overrides))
        await flush()
    }

    const requireRequest = (): Extract<
        RawInboundMessage,
        { kind: 'request' }
    > => {
        const message = context.onMessage.mock.calls.at(-1)?.[0]
        if (!message || message.kind !== 'request') {
            throw new Error('no raw request reached the registry')
        }
        return message
    }

    return { handler, walletKit, store, context, request, requireRequest }
}

describe('session requests', () => {
    it('emits a raw message carrying the stored record, with the params untouched', async () => {
        const { request, requireRequest, context } = await openSession()

        await request()

        const message = requireRequest()
        expect(message).toMatchObject({
            connectionId: TOPIC,
            correlationId: String(REQUEST_ID),
            sourceType: 'walletconnect',
            // From the RECORD, not the session: these become ARC-0001's
            // `authorizedAddresses` and the sheet's anti-spoofing identity.
            // The session names a different peer and a different account, so
            // sourcing either from it fails here.
            authorizedAccounts: [ADDRESS],
            peer: { name: 'Stored dApp' },
            rawOperation: { type: 'sign-transactions' },
        })
        // The ARC-0001 group with its JSON-RPC envelope off and every slot as
        // the dApp sent it: a copy of the schema here would strip the `msig`
        // the resolver answers 4200 for.
        expect(message.rawOperation.params).toEqual(TXN_GROUP)
        expect(context.onError).not.toHaveBeenCalled()
    })

    it("carries the request's own origin verdict on the peer, not the record's", async () => {
        const { request, requireRequest, store } = await openSession()

        await request({
            verified: {
                validation: 'INVALID',
                origin: 'https://evil.example',
            },
        })

        expect(requireRequest().peer).toEqual({
            name: 'Stored dApp',
            verification: {
                status: 'mismatch',
                verifiedOrigin: 'https://evil.example',
            },
        })
        expect((await store.get(TOPIC))?.peer.verification).toBeUndefined()
    })

    it('maps the data method to a sign-data operation, params and all', async () => {
        const { request, requireRequest } = await openSession()

        await request({ method: 'algo_signData', params: SIGN_DATA_PARAMS })

        const message = requireRequest()
        expect(message.rawOperation.type).toBe('sign-data')
        expect(message.rawOperation.params).toEqual(SIGN_DATA_PARAMS)
    })

    it('refuses a request for a topic it holds no record for', async () => {
        const { request, walletKit, context } = await openSession({ seed: [] })

        await request()

        expect(context.onMessage).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 6000 }),
            },
        })
        expect(context.onError).toHaveBeenCalledWith(
            expect.any(Error),
            expect.objectContaining({ connectionId: TOPIC }),
        )
    })

    it('refuses a request on a live session holding a removed account as disconnected', async () => {
        const { request, walletKit, context } = await openSession({
            shouldRevokeForAccountRemoval: ({ accounts }) =>
                accounts.includes(ADDRESS),
        })

        await request()

        expect(context.onMessage).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 6000 }),
            },
        })
    })

    it('refuses a request on a chain that is not the active network', async () => {
        // The session is approved for every chain the dApp asked for; the
        // active network is what decides which one may sign.
        const { request, walletKit, context } = await openSession()

        await request({ chainId: TESTNET_CHAIN_ID })

        expect(context.onMessage).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 5100 }),
            },
        })
        expect(context.onError).toHaveBeenCalledWith(
            expect.any(Error),
            expect.objectContaining({ connectionId: TOPIC }),
        )
    })

    it('refuses a method it does not serve', async () => {
        const { request, walletKit, context } = await openSession()

        await request({ method: 'algo_getAccounts' })

        expect(context.onMessage).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 5101 }),
            },
        })
        expect(context.onError).toHaveBeenCalledWith(
            expect.any(Error),
            expect.objectContaining({ connectionId: TOPIC }),
        )
    })

    it('stamps the stored record with the request time', async () => {
        // The settings list sorts on `lastActiveAt`, so without this it stays
        // in approval order for the life of the session.
        const stored = storedV2Record({
            lastActiveAt: Date.now() - ONE_DAY,
        })
        const { request, store } = await openSession({ seed: [stored] })

        await request()

        const after = await store.get(TOPIC)
        expect(after?.lastActiveAt).toBeGreaterThan(stored.lastActiveAt)
        // A full record, not a patch: a partial upsert makes the row fail its
        // own guard and vanish from every read.
        expect(after).toEqual({
            ...stored,
            lastActiveAt: after?.lastActiveAt,
        })
    })

    it('sends the slot-ordered result back to the peer', async () => {
        const { request, requireRequest, walletKit } = await openSession()
        await request()

        await requireRequest().respond({
            type: 'sign-transactions',
            signed: ['c2lnbmVk', null],
        })

        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                result: ['c2lnbmVk', null],
            },
        })
    })

    it('sends a rejection to the peer as a JSON-RPC error', async () => {
        const { request, requireRequest, walletKit } = await openSession()
        await request()

        await requireRequest().reject(new Error('user declined'))

        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: {
                    code: -32_000,
                    message: 'An error occurred during signing',
                },
            },
        })
    })

    it('rejects respond when the response never lands, leaving the request answerable', async () => {
        // The rejection is how the signing pipeline learns nothing reached the
        // peer; the registry's once-only guard releases on it so a retry can
        // still answer.
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.respondSessionRequest.mockRejectedValueOnce(
            new Error('relay down'),
        )
        const { handler } = makeHandler({ walletKit })
        const store = memoryStore([storedV2Record()])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)
        const messages: InboundMessage[] = []
        registry.subscribeToMessages(message => void messages.push(message))
        await registry.initialize()

        walletKit.emit('session_request', makeRequest())
        await flush()

        const message = messages.at(-1)
        if (!message || message.kind !== 'request') {
            throw new Error('no validated request reached the subscriber')
        }
        const result: WalletOperationResult = {
            type: 'sign-transactions',
            signed: ['c2lnbmVk', null],
        }
        await expect(message.respond(result)).rejects.toThrow(/relay down/)
        await expect(message.respond(result)).resolves.toBeUndefined()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledTimes(2)
        await registry.teardown()
    })
})

describe('empty signatures', () => {
    const stubEmptySignatures = () => {
        const adapter = dappRequestAdapterFor({
            chainId: 'algorand',
            networkId: 'mainnet',
        } as const)
        if (!adapter) throw new Error('no Algorand adapter registered')
        return vi
            .spyOn(adapter, 'emptySignaturesFor')
            .mockReturnValue({ [ADDRESS]: 'gA==' })
    }

    it("answers with the record's accounts without prompting or reporting", async () => {
        const emptySignaturesFor = stubEmptySignatures()
        const { request, walletKit, context } = await openSession()

        await request({
            method: 'algo_getEmptySignatures',
            params: { chainId: MAINNET_CHAIN_ID },
        })

        expect(emptySignaturesFor).toHaveBeenCalledWith([ADDRESS])
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                result: { [ADDRESS]: 'gA==' },
            },
        })
        expect(context.onMessage).not.toHaveBeenCalled()
        expect(context.onError).not.toHaveBeenCalled()
    })

    it('refuses, silently, params naming a chain other than the active one', async () => {
        const emptySignaturesFor = stubEmptySignatures()
        const { request, walletKit, context } = await openSession()

        await request({
            method: 'algo_getEmptySignatures',
            params: { chainId: TESTNET_CHAIN_ID },
        })

        expect(emptySignaturesFor).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 5100 }),
            },
        })
        expect(context.onError).not.toHaveBeenCalled()
    })
})

describe('request expiry', () => {
    it('withdraws an unanswered request and tells the user why', async () => {
        // WalletKit has dropped the request by now, so a late answer fails
        // with "No matching key" and the pipeline would retry into a dead id.
        const { walletKit, request, context } = await openSession()
        await request()

        walletKit.emit('session_request_expire', { id: REQUEST_ID })

        expect(context.onRequestExpired).toHaveBeenCalledWith(
            TOPIC,
            String(REQUEST_ID),
        )
        expect(context.onError).toHaveBeenCalledWith(
            expect.any(WalletConnectRequestExpiredError),
            { connectionId: TOPIC },
        )
    })

    it('ignores an expiry for a request it never surfaced', async () => {
        const { walletKit, context } = await openSession()

        walletKit.emit('session_request_expire', { id: REQUEST_ID + 1 })

        expect(context.onRequestExpired).not.toHaveBeenCalled()
        expect(context.onError).not.toHaveBeenCalled()
    })

    it('ignores an expiry for a request already answered', async () => {
        const { walletKit, request, requireRequest, context } =
            await openSession()
        await request()
        await requireRequest().respond({
            type: 'sign-transactions',
            signed: [null, null],
        })

        walletKit.emit('session_request_expire', { id: REQUEST_ID })

        expect(context.onRequestExpired).not.toHaveBeenCalled()
        expect(context.onError).not.toHaveBeenCalled()
    })
})

describe('disconnecting', () => {
    it('tells the peer and removes the record', async () => {
        const { handler, walletKit, store } = await openSession()

        await handler.disconnect(TOPIC)

        expect(walletKit.disconnectSession).toHaveBeenCalledWith({
            topic: TOPIC,
            reason: expect.objectContaining({ code: 6000 }),
        })
        expect(await store.list()).toEqual([])
    })

    it('removes the record even when the peer is unreachable', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockRejectedValue(new Error('relay down'))
        const { handler, store } = await openSession({ walletKit })

        await expect(handler.disconnect(TOPIC)).resolves.toBeUndefined()

        expect(await store.list()).toEqual([])
    })

    it('keeps a session the relay would not end out of a later restore, and ends it then', async () => {
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession(),
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        walletKit.disconnectSession.mockRejectedValueOnce(
            new Error('relay down'),
        )
        const keyValueStorage = new MemoryKeyValueStorage()
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(
            makeContext(
                memoryStore([
                    storedV2Record(),
                    storedV2Record({ id: OTHER_TOPIC }),
                ]),
            ),
        )
        await first.handler.disconnect(TOPIC)
        await first.handler.teardown()

        const { handler } = makeHandler({ walletKit, keyValueStorage })
        await handler.initialize(makeContext())
        const restored = await handler.restore()

        expect(restored.map(({ id }) => id)).toEqual([OTHER_TOPIC])
        expect(walletKit.getActiveSessions()).not.toHaveProperty(TOPIC)
    })

    it('remembers the revocation before the end reaches the relay', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockImplementation(
            () => new Promise(() => {}),
        )
        const keyValueStorage = new MemoryKeyValueStorage()
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(
            makeContext(memoryStore([storedV2Record()])),
        )
        void first.handler.disconnect(TOPIC)
        await flush()

        const { handler } = makeHandler({ walletKit, keyValueStorage })
        await handler.initialize(makeContext())

        expect(await handler.restore()).toEqual([])
    })

    it('refuses a request on a session whose disconnect was killed while the relay waited', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockImplementation(
            () => new Promise(() => {}),
        )
        const keyValueStorage = new MemoryKeyValueStorage()
        const store = memoryStore([storedV2Record()])
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(makeContext(store))
        void first.handler.disconnect(TOPIC)
        await flush()

        let open: () => void = () => undefined
        const unlocked = new Promise<void>(resolve => {
            open = resolve
        })
        const { handler } = makeHandler({
            walletKit,
            keyValueStorage,
            startWhen: () => unlocked,
        })
        const context = makeContext(store)
        await handler.initialize(context)
        expect(await handler.restore()).toEqual([])

        open()
        await flush()
        walletKit.emit('session_request', makeRequest())
        await flush()

        expect(context.onMessage).not.toHaveBeenCalled()
        expect(walletKit.respondSessionRequest).toHaveBeenCalledWith({
            topic: TOPIC,
            response: {
                id: REQUEST_ID,
                jsonrpc: '2.0',
                error: expect.objectContaining({ code: 6000 }),
            },
        })
        await handler.teardown()
    })

    it('keeps a revoked session out of every restore until the relay takes the end', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        walletKit.disconnectSession.mockRejectedValue(new Error('relay down'))
        const keyValueStorage = new MemoryKeyValueStorage()
        const first = makeHandler({ walletKit, keyValueStorage })
        await first.handler.initialize(
            makeContext(memoryStore([storedV2Record()])),
        )
        await first.handler.disconnect(TOPIC)
        await first.handler.teardown()

        const { handler } = makeHandler({ walletKit, keyValueStorage })
        await handler.initialize(makeContext())

        expect(await handler.restore()).toEqual([])
        expect(await handler.restore()).toEqual([])
    })

    it('keeps disconnect-all revocations across a restart and leaves other kinds alone', async () => {
        const v1Record: Connection = {
            ...storedV2Record({ id: 'v1-connection' }),
            kind: 'walletconnect-v1',
        }
        const walletKit = createFakeWalletKit({
            [TOPIC]: makeSession(),
            [OTHER_TOPIC]: makeSession({ topic: OTHER_TOPIC }),
        })
        // One unreachable peer must not abort the sweep.
        walletKit.disconnectSession.mockRejectedValueOnce(
            new Error('relay down'),
        )
        const keyValueStorage = new MemoryKeyValueStorage()
        const { handler } = makeHandler({ walletKit, keyValueStorage })
        const store = memoryStore([
            storedV2Record(),
            storedV2Record({ id: OTHER_TOPIC }),
            v1Record,
        ])
        await handler.initialize(makeContext(store))

        await handler.disconnectAll()

        expect((await store.list()).map(({ id }) => id)).toEqual([
            'v1-connection',
        ])
        await handler.teardown()

        const restarted = makeHandler({ walletKit, keyValueStorage })
        await restarted.handler.initialize(makeContext(store))
        expect(await restarted.handler.restore()).toEqual([])
        expect(walletKit.getActiveSessions()).toEqual({})
        expect(await store.list()).toEqual([v1Record])
        await restarted.handler.teardown()
    })

    it('removes the record when the peer hangs up', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        const store = memoryStore([storedV2Record()])
        const registry = createConnectionRegistry({ store })
        registry.register(handler)
        await registry.initialize()

        walletKit.emit('session_delete', { id: 1, topic: TOPIC })
        await flush()

        expect(await store.list()).toEqual([])
        await registry.teardown()
    })
})

describe('mid-run session expiry', () => {
    it('treats an expired session topic like a peer hang-up', async () => {
        // WalletKit forwards no `session_expire`, so a session that expires
        // while the app is open would otherwise sit in settings as active
        // until the next restore().
        const { walletKit, context } = await openSession()

        walletKit.emitExpired(`topic:${TOPIC}`)
        await flush()

        expect(context.onDisconnected).toHaveBeenCalledWith(TOPIC)
    })

    it('ignores an expiry that names no session of its own', async () => {
        const { walletKit, context } = await openSession()

        walletKit.emitExpired(`topic:${PAIRING_TOPIC}`)
        walletKit.emitExpired(`id:${REQUEST_ID}`)
        await flush()

        expect(context.onDisconnected).not.toHaveBeenCalled()
    })

    it('unbinds the expirer on teardown', async () => {
        const { handler, walletKit, context } = await openSession()
        expect(walletKit.expirerListenerCount()).toBe(1)

        await handler.teardown()
        walletKit.emitExpired(`topic:${TOPIC}`)
        await flush()

        expect(walletKit.expirerListenerCount()).toBe(0)
        expect(context.onDisconnected).not.toHaveBeenCalled()
    })
})

/** The URI trio plus `abandonPairing`, narrowed off the optional members. */
const uriPairing = (
    handler: ReturnType<typeof createWalletConnectV2Handler>,
) => {
    const { canHandleUri, pair, describeUri, abandonPairing } = handler
    if (!canHandleUri || !pair || !describeUri || !abandonPairing) {
        throw new Error('the v2 handler declares no URI pairing')
    }
    return { canHandleUri, pair, describeUri, abandonPairing }
}

describe('URI pairing', () => {
    it('claims a v2 pairing URI and declines a v1 one', () => {
        const { canHandleUri } = uriPairing(makeHandler().handler)

        expect(canHandleUri(V2_URI)).toBe(true)
        expect(canHandleUri(V1_URI)).toBe(false)
    })

    it('refuses to pair a v1 URI rather than resolving silently', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())

        await expect(uriPairing(handler).pair(V1_URI)).rejects.toThrow()
        expect(walletKit.pair).not.toHaveBeenCalled()
    })

    it('resolves with the pairing topic, which is not the session topic', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())

        await expect(uriPairing(handler).pair(V2_URI)).resolves.toBe(
            PAIRING_TOPIC,
        )

        expect(walletKit.pair).toHaveBeenCalledWith({ uri: V2_URI })
    })

    it('drops an SDK error that quotes the URI, symKey included', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())
        walletKit.pair.mockRejectedValueOnce(
            new Error(`Missing or invalid. pair() uri: ${V2_URI}`),
        )

        const error = await uriPairing(handler)
            .pair(V2_URI)
            .catch((caught: unknown) => caught)

        expect(error).toBeInstanceOf(WalletConnectError)
        expect((error as WalletConnectError).message).not.toContain(SYM_KEY)
        expect((error as WalletConnectError).originalError).toBeUndefined()
    })

    it('passes an SDK error that does not quote the URI through', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())
        const sdkError = new Error(
            `Pairing already exists: ${PAIRING_TOPIC}. Please try again with a new connection URI.`,
        )
        walletKit.pair.mockRejectedValueOnce(sdkError)

        await expect(uriPairing(handler).pair(V2_URI)).rejects.toBe(sdkError)
    })

    it('describes a URI without its symKey', () => {
        const { describeUri } = uriPairing(makeHandler().handler)

        const described = describeUri(V2_URI)

        expect(JSON.stringify(described)).not.toContain('symKey')
        expect(JSON.stringify(described)).not.toContain(SYM_KEY)
        expect(described).toEqual({
            version: '2',
            topic: PAIRING_TOPIC,
            relay: 'irn',
        })
    })
})

type OpenProposalOptions = {
    walletKit?: FakeWalletKit
    seed?: Connection[]
    origin?: ConnectionOrigin
    proposal?: WalletKitSessionProposal
    getNetworkId?: () => string
    keyValueStorage?: MemoryKeyValueStorage
}

/**
 * Pairs through the registry and hands back everything the assertions need.
 * The registry is the subject on purpose: the proposal invariants are what a
 * caller sees, not what the handler happens to hold.
 */
const openPairing = async (options: OpenProposalOptions = {}) => {
    const walletKit = options.walletKit ?? createFakeWalletKit()
    const { handler } = makeHandler({
        walletKit,
        getNetworkId: options.getNetworkId,
        keyValueStorage: options.keyValueStorage,
    })
    const store = memoryStore(options.seed ?? [])
    const registry = createConnectionRegistry({ store })
    registry.register(handler)
    const proposals: ConnectionProposal[] = []
    registry.subscribeToProposals(next => void proposals.push(next))
    const errors: { error: Error; scope?: ConnectionErrorScope }[] = []
    registry.subscribeToErrors(
        (error, scope) =>
            void errors.push({
                error,
                scope,
            }),
    )
    await registry.initialize()

    const pairingId = await registry.pair(
        V2_URI,
        options.origin ? { origin: options.origin } : undefined,
    )

    const propose = async (
        proposal: WalletKitSessionProposal = makeProposal(),
    ): Promise<void> => {
        walletKit.emit('session_proposal', proposal)
        await flush()
    }

    const requireProposal = (): ConnectionProposal => {
        const proposal = proposals.at(-1)
        if (!proposal) throw new Error('the peer proposal never arrived')
        return proposal
    }

    return {
        handler,
        walletKit,
        store,
        registry,
        pairingId,
        proposals,
        errors,
        propose,
        requireProposal,
    }
}

const openProposal = async (options: OpenProposalOptions = {}) => {
    const opened = await openPairing(options)
    await opened.propose(options.proposal)
    return opened
}

describe('session proposals', () => {
    it('carries the requester origin handed to pair', async () => {
        const { requireProposal } = await openProposal({
            origin: {
                source: 'in-app',
                requesterOrigin: 'https://dapp.example',
            },
        })

        expect(requireProposal().requesterOrigin).toBe('https://dapp.example')
    })

    it('has no requester origin when pair was given none', async () => {
        const { requireProposal } = await openProposal({
            origin: { source: 'qr' },
        })

        expect(requireProposal()).not.toHaveProperty('requesterOrigin')
    })

    it('carries the pairing topic and the networks the CAIP-2 chains name', async () => {
        const { pairingId, requireProposal, registry } = await openProposal()

        const proposal = requireProposal()

        expect(proposal.kind).toBe(WALLET_CONNECT_V2_KIND)
        expect(proposal.pairingId).toBe(PAIRING_TOPIC)
        expect(proposal.pairingId).toBe(pairingId)
        expect(proposal.requested.networks).toEqual(['mainnet'])
        expect(proposal.requested.chains).toEqual(['algorand'])
        expect(proposal.requested.methods).toEqual(['algo_signTxn'])
        expect(proposal.peer.name).toBe('Test dApp')
        // The proposal reports SECONDS; every other expiry here is ms.
        expect(proposal.expiresAt).toBe(1_800_000_000_000)
        await registry.teardown()
    })

    it('carries an attested origin on the peer', async () => {
        const { requireProposal, registry } = await openProposal({
            proposal: makeProposal({}, { validation: 'VALID' }),
        })

        expect(requireProposal().peer.verification).toEqual({
            status: 'valid',
            verifiedOrigin: 'https://dapp.example',
        })
        await registry.teardown()
    })

    it('carries an attested origin that differs from the claimed url as a mismatch', async () => {
        const { requireProposal, registry } = await openProposal({
            proposal: makeProposal(
                {},
                { validation: 'INVALID', origin: 'https://evil.example' },
            ),
        })

        expect(requireProposal().peer.verification).toEqual({
            status: 'mismatch',
            verifiedOrigin: 'https://evil.example',
        })
        await registry.teardown()
    })

    it('carries an unattested proposal as unknown, without the echoed origin', async () => {
        const { requireProposal, registry } = await openProposal()

        expect(requireProposal().peer.verification).toEqual({
            status: 'unknown',
        })
        await registry.teardown()
    })

    it('maps the optional namespaces back to networks, keeping only the selected one', async () => {
        const { requireProposal, registry } = await openProposal({
            proposal: makeProposal({
                optionalNamespaces: {
                    algorand: {
                        chains: [TESTNET_CHAIN_ID, 'eip155:1'],
                        methods: ['algo_signData', 'eth_sign'],
                        events: [],
                    },
                },
            }),
        })

        const proposal = requireProposal()

        expect(proposal.requested.networks).toEqual(['mainnet'])
        // `eth_sign` is not a method this wallet implements.
        expect(proposal.requested.methods).toEqual([
            'algo_signTxn',
            'algo_signData',
        ])
        await registry.teardown()
    })

    it('rejects a proposal for chains it has no network for, and never surfaces it', async () => {
        const { proposals, walletKit, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [`algorand:${'z'.repeat(32)}`],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: expect.any(Number) }),
        })
        expect(errors.at(-1)?.scope).toEqual({ pairingId: PAIRING_TOPIC })
        await registry.teardown()
    })

    it('rejects a proposal requiring a network that is not the selected one, and never surfaces it', async () => {
        const { proposals, walletKit, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [TESTNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: expect.any(Number) }),
        })
        expect(errors.at(-1)?.error).toBeInstanceOf(
            WalletConnectUnselectedNetworkError,
        )
        await registry.teardown()
    })

    it('does not suggest a mode switch when the required networks span both modes', async () => {
        const { proposals, walletKit, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID, TESTNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledTimes(1)
        expect(errors.at(-1)?.error).toBeInstanceOf(
            WalletConnectUnsupportedChainsError,
        )
        await registry.teardown()
    })

    it('tells the user to switch modes when an optional-only proposal names only the network Pera is not on', async () => {
        const { proposals, walletKit, errors, registry } = await openProposal({
            getNetworkId: () => 'testnet',
            proposal: makeProposal({
                requiredNamespaces: {},
                optionalNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledTimes(1)
        expect(errors.at(-1)?.error).toBeInstanceOf(
            WalletConnectUnselectedNetworkError,
        )
        await registry.teardown()
    })

    it('keeps the unsupported-network refusal for a proposal naming only chains Pera never serves', async () => {
        const { proposals, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {},
                optionalNamespaces: {
                    algorand: {
                        chains: ['algorand:not-a-real-genesis-hash'],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(errors.at(-1)?.error).toBeInstanceOf(
            WalletConnectUnsupportedChainsError,
        )
        await registry.teardown()
    })

    it('rejects a proposal requiring a method Pera does not serve', async () => {
        // `algo_getAccounts` is v1's own third permission and has no v2
        // equivalent; shown, it would fail under Connect with a raw library
        // error no retry can fix.
        const { proposals, walletKit, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        methods: ['algo_signTxn', 'algo_getAccounts'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: 5101 }),
        })
        expect(errors.at(-1)?.scope).toEqual({ pairingId: PAIRING_TOPIC })
        // Same teardown a user rejection gets: a live pairing lets a
        // persistent dApp re-propose into an error toast from nowhere.
        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        await registry.teardown()
    })

    it('clears the pairing origin when it screens a proposal out', async () => {
        const { walletKit, propose, requireProposal, registry } =
            await openProposal({
                origin: ORIGIN,
                proposal: makeProposal({
                    requiredNamespaces: {
                        algorand: {
                            chains: [MAINNET_CHAIN_ID],
                            methods: ['algo_getAccounts'],
                            events: [],
                        },
                    },
                }),
            })
        walletKit.approveSession.mockImplementationOnce(
            async ({ namespaces }) =>
                makeSession({ topic: OTHER_TOPIC, namespaces }),
        )

        await propose()
        const connection = await requireProposal().approve([ADDRESS])

        expect(connection.origin).toBeUndefined()
        await registry.teardown()
    })

    it('rejects a proposal naming no chain it can serve, and tears the pairing down', async () => {
        // Screening only sees the REQUIRED namespaces, so a proposal that
        // asks for everything optionally reaches the network resolution and
        // dies there.
        const { proposals, walletKit, errors, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {},
                optionalNamespaces: {},
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: expect.any(Number) }),
        })
        expect(errors.at(-1)?.scope).toEqual({ pairingId: PAIRING_TOPIC })
        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        await registry.teardown()
    })

    it('rejects a proposal requiring an unknown chain beside a known one', async () => {
        const { proposals, walletKit, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [
                            MAINNET_CHAIN_ID,
                            `algorand:${'z'.repeat(32)}`,
                        ],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: 5100 }),
        })
        await registry.teardown()
    })

    it('rejects a proposal requiring a namespace outside algorand', async () => {
        const { proposals, walletKit, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                    eip155: {
                        chains: ['eip155:1'],
                        methods: ['eth_sign'],
                        events: [],
                    },
                },
            }),
        })

        expect(proposals).toEqual([])
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: 5104 }),
        })
        await registry.teardown()
    })

    it('approves a proposal that requires accountsChanged', async () => {
        // Pera never emits it, but refusing every dApp that lists a standard
        // session event is the worse trade: v1 notifies nothing either.
        const { walletKit, requireProposal, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: ['accountsChanged'],
                    },
                },
            }),
        })

        await requireProposal().approve([ADDRESS])

        expect(walletKit.approveSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            namespaces: {
                algorand: {
                    chains: [MAINNET_CHAIN_ID],
                    methods: ['algo_signTxn'],
                    events: ['accountsChanged'],
                    accounts: [`${MAINNET_CHAIN_ID}:${ADDRESS}`],
                },
            },
        })
        await registry.teardown()
    })

    it('settles the proposal on proposal_expire rather than leaving it pending', async () => {
        const { walletKit, requireProposal, errors, registry } =
            await openProposal()
        const proposal = requireProposal()

        walletKit.emit('proposal_expire', { id: PROPOSAL_ID })

        expect(errors.at(-1)?.scope).toEqual({ pairingId: PAIRING_TOPIC })
        await expect(proposal.approve([ADDRESS])).rejects.toThrow()
        // The pairing goes with it: a second proposal on a pairing whose
        // origin has been cleared would approve with no origin at all.
        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        await registry.teardown()
    })
})

describe('approving a proposal', () => {
    it('writes a full record keyed by the SESSION topic, with the pairing origin', async () => {
        const { store, walletKit, requireProposal, registry } =
            await openProposal({ origin: ORIGIN })

        const connection = await requireProposal().approve([ADDRESS])

        expect(connection.id).toBe(TOPIC)
        expect(connection.origin).toEqual(ORIGIN)
        expect(isWalletConnectV2Connection(connection)).toBe(true)
        const stored = await store.get(TOPIC)
        expect(stored).toEqual(connection)
        expect(walletKit.approveSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            namespaces: {
                algorand: {
                    chains: [MAINNET_CHAIN_ID],
                    methods: ['algo_signTxn'],
                    events: [],
                    accounts: [`${MAINNET_CHAIN_ID}:${ADDRESS}`],
                },
            },
        })
        await registry.teardown()
    })

    it('persists the peer without the per-message origin verdict', async () => {
        const { store, requireProposal, registry } = await openProposal({
            proposal: makeProposal({}, { validation: 'VALID' }),
        })

        await requireProposal().approve([ADDRESS])

        expect((await store.get(TOPIC))?.peer.verification).toBeUndefined()
        await registry.teardown()
    })

    it('approves every selected address on the selected network only', async () => {
        const { walletKit, requireProposal, registry } = await openProposal({
            proposal: makeProposal({
                requiredNamespaces: {},
                optionalNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID, TESTNET_CHAIN_ID],
                        methods: ['algo_signTxn', 'algo_signData'],
                        events: [],
                    },
                },
            }),
        })

        await requireProposal().approve([ADDRESS, OTHER_ADDRESS])

        expect(walletKit.approveSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            namespaces: {
                algorand: {
                    chains: [MAINNET_CHAIN_ID],
                    methods: ['algo_signTxn', 'algo_signData'],
                    events: [],
                    accounts: [
                        `${MAINNET_CHAIN_ID}:${ADDRESS}`,
                        `${MAINNET_CHAIN_ID}:${OTHER_ADDRESS}`,
                    ],
                },
            },
        })
        await registry.teardown()
    })

    it('refuses to grant a network the sheet never showed when the selection moves while it is open', async () => {
        let networkId = 'mainnet'
        const { walletKit, requireProposal, registry } = await openProposal({
            getNetworkId: () => networkId,
            proposal: makeProposal({
                requiredNamespaces: {},
                optionalNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID, TESTNET_CHAIN_ID],
                        methods: ['algo_signTxn'],
                        events: [],
                    },
                },
            }),
        })
        expect(requireProposal().requested.networks).toEqual(['mainnet'])

        networkId = 'testnet'

        await expect(requireProposal().approve([ADDRESS])).rejects.toThrow(
            WalletConnectInvalidNetworkError,
        )
        expect(walletKit.approveSession).not.toHaveBeenCalled()
        await registry.teardown()
    })

    it('carries the stored origin and createdAt when the same dApp re-approves', async () => {
        // The session is live too, or reconciliation prunes the record before
        // the re-approval can carry anything off it.
        const stored = storedV2Record({ origin: ORIGIN })
        const { requireProposal, registry } = await openProposal({
            seed: [stored],
            walletKit: createFakeWalletKit({ [TOPIC]: makeSession() }),
        })

        const connection = await requireProposal().approve([ADDRESS])

        expect(connection.origin).toEqual(ORIGIN)
        expect(connection.createdAt).toBe(stored.createdAt)
        await registry.teardown()
    })

    it('refuses a second approve or reject on one proposal', async () => {
        const { requireProposal, registry } = await openProposal()
        const proposal = requireProposal()

        await proposal.approve([ADDRESS])

        await expect(proposal.approve([ADDRESS])).rejects.toThrow()
        await expect(proposal.reject()).rejects.toThrow()
        await registry.teardown()
    })

    it('leaves the proposal answerable when the approval fails, so Connect can be retried', async () => {
        const walletKit = createFakeWalletKit()
        walletKit.approveSession.mockRejectedValueOnce(new Error('relay down'))
        const { requireProposal, errors, registry } = await openProposal({
            walletKit,
        })
        const proposal = requireProposal()

        await expect(proposal.approve([ADDRESS])).rejects.toThrow(/relay down/)

        expect(errors.at(-1)?.scope).toEqual({ pairingId: PAIRING_TOPIC })
        const connection = await proposal.approve([ADDRESS])
        expect(connection.id).toBe(TOPIC)
        await registry.teardown()
    })

    it('disconnects a session it settled but could not record', async () => {
        // Otherwise the dApp holds a live session the wallet has no row for:
        // invisible in settings, and unanswerable when it sends a request.
        const walletKit = createFakeWalletKit()
        walletKit.approveSession.mockResolvedValueOnce(
            makeSession({
                namespaces: {
                    eip155: {
                        accounts: ['eip155:1:0xabc'],
                        methods: ['eth_sign'],
                        events: [],
                    },
                },
            }),
        )
        const { requireProposal, store, registry } = await openProposal({
            walletKit,
        })
        const proposal = requireProposal()

        await expect(proposal.approve([ADDRESS])).rejects.toThrow()

        expect(walletKit.disconnectSession).toHaveBeenCalledWith({
            topic: TOPIC,
            reason: expect.objectContaining({ code: expect.any(Number) }),
        })
        expect(await store.list()).toEqual([])
        // Still answerable: the failure was the wallet's, not the user's.
        await expect(proposal.approve([ADDRESS])).resolves.toMatchObject({
            id: TOPIC,
        })
        await registry.teardown()
    })

    it('does not restore a session whose approval could not be recorded or ended', async () => {
        const keyValueStorage = new MemoryKeyValueStorage()
        const { requireProposal, store, registry, walletKit } =
            await openProposal({ keyValueStorage })
        vi.spyOn(store, 'upsert').mockRejectedValueOnce(
            new Error('write failed'),
        )
        walletKit.disconnectSession.mockRejectedValueOnce(new Error('offline'))

        await expect(requireProposal().approve([ADDRESS])).rejects.toThrow(
            'write failed',
        )
        await registry.teardown()

        const { handler } = makeHandler({ walletKit, keyValueStorage })
        await handler.initialize(makeContext(store))
        expect(await handler.restore()).toEqual([])
        expect(walletKit.getActiveSessions()).not.toHaveProperty(TOPIC)
        await handler.teardown()
    })

    it('refuses an approval with no accounts without consuming the proposal', async () => {
        const { requireProposal, walletKit, registry } = await openProposal()
        const proposal = requireProposal()

        await expect(proposal.approve([])).rejects.toThrow()

        expect(walletKit.approveSession).not.toHaveBeenCalled()
        await expect(proposal.approve([ADDRESS])).resolves.toMatchObject({
            id: TOPIC,
        })
        await registry.teardown()
    })

    it('keeps the pairing origin for a later proposal on an approved pairing', async () => {
        const walletKit = createFakeWalletKit()
        const origin: ConnectionOrigin = {
            ...ORIGIN,
            requesterOrigin: 'https://dapp.example',
        }
        const { propose, requireProposal, registry } = await openProposal({
            walletKit,
            origin,
        })
        const first = await requireProposal().approve([ADDRESS])
        expect(first.origin).toEqual(origin)

        walletKit.approveSession.mockImplementationOnce(
            async ({ namespaces }) =>
                makeSession({ topic: OTHER_TOPIC, namespaces }),
        )
        await propose(makeNextProposal())
        expect(requireProposal().requesterOrigin).toBe('https://dapp.example')
        const second = await requireProposal().approve([ADDRESS])

        expect(second.id).toBe(OTHER_TOPIC)
        expect(second.origin).toEqual(origin)
        await registry.teardown()
    })

    it('recovers the pairing origin from its live session after a restart', async () => {
        const origin: ConnectionOrigin = {
            ...ORIGIN,
            requesterOrigin: 'https://dapp.example',
        }
        const { walletKit, requireProposal, registry, store } =
            await openProposal({ origin })
        await requireProposal().approve([ADDRESS])
        await registry.teardown()

        const { handler } = makeHandler({ walletKit })
        const context = makeContext(store)
        await handler.initialize(context)
        walletKit.emit('session_proposal', makeNextProposal())
        await flush()

        expect(walletKit.rejectSession).not.toHaveBeenCalled()
        expect(context.onProposal).toHaveBeenCalledWith(
            expect.objectContaining({
                proposalId: String(NEXT_PROPOSAL_ID),
                requesterOrigin: 'https://dapp.example',
            }),
        )
        await handler.teardown()
    })

    it('refuses, reports and releases a restored pairing whose origin is gone', async () => {
        const { handler, walletKit } = makeHandler({
            walletKit: createFakeWalletKit({ [TOPIC]: makeSession() }),
        })
        const context = makeContext()
        await handler.initialize(context)

        walletKit.emit('session_proposal', makeProposal())
        await flush()

        expect(context.onProposal).not.toHaveBeenCalled()
        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ code: expect.any(Number) }),
        })
        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        expect(context.onError).toHaveBeenCalledWith(
            expect.any(WalletConnectError),
            { pairingId: PAIRING_TOPIC },
        )
        await handler.teardown()
    })

    it('clears the pairing origin when the proposal expires', async () => {
        const { walletKit, propose, requireProposal, registry } =
            await openProposal({ origin: ORIGIN })

        walletKit.emit('proposal_expire', { id: PROPOSAL_ID })

        await propose(makeNextProposal())
        const connection = await requireProposal().approve([ADDRESS])
        expect(connection.origin).toBeUndefined()
        await registry.teardown()
    })
})

describe('several proposals on one pairing', () => {
    const openTwo = async () => {
        const harness = await openProposal({ origin: ORIGIN })
        const first = harness.requireProposal()
        await harness.propose(makeNextProposal())
        const second = harness.requireProposal()
        return { ...harness, first, second }
    }

    it('lets the others expire silently once one is approved', async () => {
        const { walletKit, first, errors, registry } = await openTwo()
        await first.approve([ADDRESS])

        walletKit.emit('proposal_expire', { id: NEXT_PROPOSAL_ID })

        expect(errors).toEqual([])
        expect(walletKit.pairingDisconnect).not.toHaveBeenCalled()
        await registry.teardown()
    })

    it('lets the others expire silently once one is declined', async () => {
        const { walletKit, first, errors, registry } = await openTwo()
        await first.reject()

        walletKit.emit('proposal_expire', { id: NEXT_PROPOSAL_ID })

        expect(errors).toEqual([])
        await registry.teardown()
    })

    it('keeps the others answerable when the approval fails', async () => {
        const { walletKit, first, second, store, registry } = await openTwo()
        walletKit.approveSession.mockRejectedValueOnce(new Error('relay down'))
        await expect(first.approve([ADDRESS])).rejects.toThrow('relay down')

        await second.approve([ADDRESS])

        expect(await store.list()).toHaveLength(1)
        await registry.teardown()
    })

    it('answers every one when all are declined together', async () => {
        const { walletKit, first, second, registry } = await openTwo()

        await Promise.all([first.reject(), second.reject()])

        expect(walletKit.rejectSession).toHaveBeenCalledTimes(2)
        await registry.teardown()
    })
})

describe('approving a proposal that asks for empty signatures', () => {
    it('approves the method without listing it as a permission', async () => {
        const { walletKit, requireProposal, registry } = await openProposal({
            proposal: makeProposal({
                optionalNamespaces: {
                    algorand: {
                        chains: [MAINNET_CHAIN_ID],
                        methods: ['algo_getEmptySignatures'],
                        events: [],
                    },
                },
            }),
        })

        expect(requireProposal().requested.methods).toEqual(['algo_signTxn'])
        await requireProposal().approve([ADDRESS])

        expect(walletKit.approveSession).toHaveBeenCalledWith(
            expect.objectContaining({
                namespaces: {
                    algorand: expect.objectContaining({
                        methods: ['algo_signTxn', 'algo_getEmptySignatures'],
                    }),
                },
            }),
        )
        await registry.teardown()
    })
})

describe('rejecting a proposal', () => {
    it('tells the peer and writes nothing', async () => {
        const { store, walletKit, requireProposal, registry } =
            await openProposal({ origin: ORIGIN })

        await requireProposal().reject('No thanks')

        expect(walletKit.rejectSession).toHaveBeenCalledWith({
            id: PROPOSAL_ID,
            reason: expect.objectContaining({ message: 'No thanks' }),
        })
        expect(walletKit.approveSession).not.toHaveBeenCalled()
        expect(await store.list()).toEqual([])
        await registry.teardown()
    })

    it('clears the origin, so the next proposal on that pairing approves without one', async () => {
        const { propose, requireProposal, registry } = await openProposal({
            origin: ORIGIN,
        })
        await requireProposal().reject()

        await propose()
        const connection = await requireProposal().approve([ADDRESS])

        expect(connection.origin).toBeUndefined()
        await registry.teardown()
    })

    it('expires the pairing, so a persistent dApp cannot re-propose', async () => {
        const { walletKit, requireProposal, registry } = await openProposal()

        await requireProposal().reject()

        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        await registry.teardown()
    })

    it('survives a relay that will not expire the pairing', async () => {
        const walletKit = createFakeWalletKit()
        walletKit.pairingDisconnect.mockRejectedValue(new Error('relay down'))
        const { requireProposal, registry } = await openProposal({ walletKit })

        await expect(requireProposal().reject()).resolves.toBeUndefined()
        await registry.teardown()
    })
})

describe('abandonPairing', () => {
    it('expires the pairing and drops a proposal that arrives afterwards', async () => {
        const { walletKit, proposals, registry, pairingId, propose } =
            await openPairing()

        registry.abandonPairing(pairingId)
        await propose()

        expect(walletKit.pairingDisconnect).toHaveBeenCalledWith({
            topic: PAIRING_TOPIC,
        })
        // A pairing the user gave up on must not pop a sheet from nowhere.
        expect(proposals).toEqual([])
        await registry.teardown()
    })

    it('clears the origin, so a re-pairing without one approves without one', async () => {
        const { registry, pairingId, propose, requireProposal } =
            await openPairing({ origin: ORIGIN })
        registry.abandonPairing(pairingId)

        await registry.pair(V2_URI)
        await propose()
        const connection = await requireProposal().approve([ADDRESS])

        expect(connection.origin).toBeUndefined()
        await registry.teardown()
    })
})

describe('origin bookkeeping', () => {
    it('drops a stale origin when the same pairing is re-paired without one', async () => {
        const { registry, propose, requireProposal } = await openPairing({
            origin: ORIGIN,
        })

        await registry.pair(V2_URI)

        await propose()
        const connection = await requireProposal().approve([ADDRESS])
        expect(connection.origin).toBeUndefined()
        await registry.teardown()
    })

    it('forgets pending origins on teardown', async () => {
        const { handler, walletKit } = makeHandler()
        await handler.initialize(makeContext())
        await uriPairing(handler).pair(V2_URI, { origin: ORIGIN })
        await handler.teardown()

        const next = makeContext()
        await handler.initialize(next)
        walletKit.emit('session_proposal', makeProposal())
        await flush()

        const proposal = next.onProposal.mock.calls.at(-1)?.[0]
        if (!proposal) throw new Error('the peer proposal never arrived')
        const connection = await proposal.approve([ADDRESS])
        expect(connection.origin).toBeUndefined()
        await handler.teardown()
    })
})

const algorandScope = (networkId: string) =>
    ({ chainId: 'algorand', networkId }) as const

describe('matchesChainScope', () => {
    it('accepts the network whose CAIP-2 id the session was approved for', async () => {
        const walletKit = createFakeWalletKit({ [TOPIC]: makeSession() })
        const { handler } = makeHandler({ walletKit })
        await handler.initialize(makeContext())
        const [record] = await handler.restore()

        expect(
            handler.matchesChainScope(record, algorandScope('mainnet')),
        ).toBe(true)
        expect(
            handler.matchesChainScope(record, algorandScope('testnet')),
        ).toBe(false)
        // `custom` has no CAIP-2 identity, so no session can claim it.
        expect(handler.matchesChainScope(record, algorandScope('custom'))).toBe(
            false,
        )
        // No CAIP-2 id is claimed for another chain's scope either.
        expect(
            handler.matchesChainScope(record, {
                chainId: 'ethereum',
                networkId: 'mainnet',
            }),
        ).toBe(false)
    })
})
