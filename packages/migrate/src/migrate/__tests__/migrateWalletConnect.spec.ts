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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { LegacyWalletConnectV1Session } from '@perawallet/wallet-extension-platform'
import type { Connection } from '@perawallet/wallet-extension-connections'
import { createConnectionStore } from '@perawallet/wallet-extension-connections'
import { migrateWalletConnect } from '../migrateWalletConnect'

const { accountsState, keystoreCommit, connectionsStorage } = vi.hoisted(() => {
    const map = new Map<string, string>()
    const defaultSetItem = (k: string, v: string) => void map.set(k, v)
    return {
        accountsState: { accounts: [] as WalletAccount[] },
        keystoreCommit: vi.fn(
            async (clientId: string, _key: string) =>
                `wc1-session-key:${clientId}`,
        ),
        connectionsStorage: {
            map,
            defaultSetItem,
            trim: vi.fn(),
            getItem: (k: string) => map.get(k) ?? null,
            setItem: defaultSetItem,
            removeItem: (k: string) => void map.delete(k),
        },
    }
})

vi.mock(import('@perawallet/wallet-core-accounts'), async importOriginal => ({
    ...(await importOriginal()),
    useAccountsStore: {
        getState: () => accountsState,
    } as never,
}))

const watchAccount = (address: string): WalletAccount => ({
    id: `id-${address}`,
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

type WalletConnectModule =
    typeof import('@perawallet/wallet-core-walletconnect')

// Aliased to source in this package's vitest config; held in variables so
// they stay out of tsc's program, since the package exports no subpaths.
const { PEER_MODULE, CONNECTION_MODULE } = vi.hoisted(() => ({
    PEER_MODULE: '@perawallet/wallet-core-walletconnect/shared/peer',
    CONNECTION_MODULE: '@perawallet/wallet-core-walletconnect/v1/connection',
}))

// The barrel drags in RN-only deps that do not resolve here, so the constant
// is spelled out and the pure helpers the migrator shares with the blob
// importer are loaded straight from source.
vi.mock('@perawallet/wallet-core-walletconnect', async () => {
    const peer: Pick<WalletConnectModule, 'toPeer'> = await import(
        /* @vite-ignore */ PEER_MODULE
    )
    const connection: Pick<
        WalletConnectModule,
        'buildWalletConnectV1Connection' | 'isWalletConnectV1Connection'
    > = await import(/* @vite-ignore */ CONNECTION_MODULE)
    return {
        createKeystoreSessionKeyStore: () => ({
            commit: keystoreCommit,
            has: () => false,
            read: async () => null,
            remove: async () => {},
        }),
        toPeer: peer.toPeer,
        buildWalletConnectV1Connection:
            connection.buildWalletConnectV1Connection,
        isWalletConnectV1Connection: connection.isWalletConnectV1Connection,
    }
})

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        connections: {
            store: createConnectionStore({ storage: connectionsStorage }),
        },
    }),
}))

const { getProvider } = await import('@perawallet/wallet-extension-provider')

const buildSession = (
    overrides: Partial<LegacyWalletConnectV1Session> = {},
): LegacyWalletConnectV1Session => ({
    id: '42',
    peerMeta: {
        name: 'Test dApp',
        url: 'https://example.com',
        icons: ['https://example.com/icon.png'],
        description: 'A dApp',
    },
    isConnected: true,
    isSubscribed: true,
    dateTimestampMs: 1_700_000_000_000,
    fallbackBrowserGroupResponse: null,
    connectedAccounts: ['CONNECTED_ADDR'],
    sessionMetaJson: JSON.stringify({
        bridge: 'https://bridge.walletconnect.org',
        key: 'handshake-key',
        topic: 'topic-1',
        version: '1',
    }),
    clientId: 'client-1',
    peerId: 'peer-1',
    handshakeId: 1_690_000_000_000_001,
    currentKey: 'current-key',
    approvedAccounts: ['APPROVED_ADDR'],
    chainId: 416_002,
    ...overrides,
})

const listConnections = (): Promise<Connection[]> =>
    getProvider().connections.store.list()

/** A stored v1 record as the handler writes it; a topic only counts as seen on one of these. */
const existingV1 = (id: string, handshakeTopic: string): Connection => ({
    id,
    kind: 'walletconnect-v1',
    name: 'Existing',
    peer: { name: 'Existing' },
    accounts: [],
    secretRef: `wc1-session-key:${id}`,
    status: 'active',
    createdAt: 0,
    lastActiveAt: 0,
    metadata: {
        bridge: 'https://bridge.walletconnect.org',
        handshakeTopic,
        peerId: 'peer-existing',
        chainId: 416_002,
    },
})

const MIGRATED_AT = 1_800_000_000_000

describe('migrateWalletConnect', () => {
    beforeEach(() => {
        keystoreCommit.mockReset()
        keystoreCommit.mockImplementation(
            async (clientId: string) => `wc1-session-key:${clientId}`,
        )
        connectionsStorage.map.clear()
        connectionsStorage.trim.mockClear()
        connectionsStorage.setItem = connectionsStorage.defaultSetItem
        accountsState.accounts = [
            watchAccount('APPROVED_ADDR'),
            watchAccount('CONNECTED_ADDR'),
        ]
    })

    it('maps an Android-shaped session field-by-field, preferring currentKey and approvedAccounts', async () => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(MIGRATED_AT)
        onTestFinished(() => {
            vi.useRealTimers()
        })

        const result = await migrateWalletConnect([buildSession()], 'algorand')

        expect(result).toEqual({ imported: 1, skipped: 0 })
        const written = await listConnections()
        expect(written).toHaveLength(1)
        expect(written[0]).toEqual({
            id: 'client-1',
            kind: 'walletconnect-v1',
            name: 'Test dApp',
            peer: {
                name: 'Test dApp',
                url: 'https://example.com',
                icons: ['https://example.com/icon.png'],
                description: 'A dApp',
            },
            accounts: ['APPROVED_ADDR'],
            secretRef: 'wc1-session-key:client-1',
            status: 'inactive',
            createdAt: 1_700_000_000_000,
            // The native export has no activity time, so the migration stands in.
            lastActiveAt: MIGRATED_AT,
            metadata: {
                bridge: 'https://bridge.walletconnect.org',
                handshakeTopic: 'topic-1',
                peerId: 'peer-1',
                chainId: 416_002,
                handshakeId: 1_690_000_000_000_001,
            },
        })
        expect(keystoreCommit).toHaveBeenCalledWith('client-1', 'current-key')
    })

    it('omits empty peer fields the way the blob importer does', async () => {
        await migrateWalletConnect(
            [
                buildSession({
                    peerMeta: {
                        name: ' Padded ',
                        url: '',
                        icons: [],
                        description: '',
                    },
                }),
            ],
            'algorand',
        )

        const written = await listConnections()
        expect(written[0].peer).toEqual({ name: 'Padded', icons: [] })
        expect(written[0].name).toBe('Padded')
    })

    it('maps an iOS-shaped session: handshake key fallback, handshakeId omitted', async () => {
        const result = await migrateWalletConnect(
            [
                buildSession({
                    currentKey: null,
                    handshakeId: null,
                }),
            ],
            'algorand',
        )

        expect(result).toEqual({ imported: 1, skipped: 0 })
        const written = await listConnections()
        expect(keystoreCommit).toHaveBeenCalledWith('client-1', 'handshake-key')
        // Absent, not `undefined`: the v1 handler's replay guard tests `!== undefined`.
        expect(written[0].metadata).not.toHaveProperty('handshakeId')
    })

    it('preserves the legacy chainId', async () => {
        await migrateWalletConnect(
            [buildSession({ chainId: 416_002 })],
            'algorand',
        )

        const written = await listConnections()
        expect(written[0].metadata?.chainId).toBe(416_002)
    })

    it('skips a session whose chainId is unknown rather than guessing the network', async () => {
        const result = await migrateWalletConnect(
            [buildSession({ chainId: null })],
            'algorand',
        )

        expect(result).toEqual({ imported: 0, skipped: 1 })
        expect(await listConnections()).toHaveLength(0)
    })

    it('falls back to connectedAccounts when approvedAccounts is null or empty', async () => {
        await migrateWalletConnect(
            [
                buildSession({ approvedAccounts: null }),
                buildSession({
                    approvedAccounts: [],
                    clientId: 'client-2',
                    sessionMetaJson: JSON.stringify({
                        bridge: 'https://bridge.walletconnect.org',
                        key: 'k2',
                        topic: 'topic-2',
                        version: '1',
                    }),
                }),
            ],
            'algorand',
        )

        const written = await listConnections()
        expect(written[0].accounts).toEqual(['CONNECTED_ADDR'])
        expect(written[1].accounts).toEqual(['CONNECTED_ADDR'])
    })

    it('normalizes epoch-seconds dateTimestampMs to ms', async () => {
        await migrateWalletConnect(
            [buildSession({ dateTimestampMs: 1_700_000_000 })],
            'algorand',
        )

        const written = await listConnections()
        expect(written[0].createdAt).toBe(1_700_000_000_000)
    })

    it.each([
        ['clientId', { clientId: null }],
        ['peerId', { peerId: null }],
        [
            'key',
            {
                currentKey: null,
                sessionMetaJson: JSON.stringify({
                    bridge: 'https://bridge.walletconnect.org',
                    topic: 'topic-1',
                    version: '1',
                }),
            },
        ],
        [
            'bridge',
            {
                sessionMetaJson: JSON.stringify({
                    key: 'k',
                    topic: 'topic-1',
                    version: '1',
                }),
            },
        ],
        [
            'topic',
            {
                sessionMetaJson: JSON.stringify({
                    bridge: 'https://bridge.walletconnect.org',
                    key: 'k',
                    version: '1',
                }),
            },
        ],
        ['accounts', { approvedAccounts: null, connectedAccounts: [] }],
    ] as const)(
        'skips a session missing %s and writes nothing',
        async (_label, overrides) => {
            const result = await migrateWalletConnect(
                [
                    buildSession(
                        overrides as Partial<LegacyWalletConnectV1Session>,
                    ),
                ],
                'algorand',
            )

            expect(result).toEqual({ imported: 0, skipped: 1 })
            expect(await listConnections()).toHaveLength(0)
        },
    )

    it('skips sessions already in the store by id or handshakeTopic', async () => {
        const store = getProvider().connections.store
        await store.upsert(existingV1('client-1', 'other'))
        await store.upsert(existingV1('other-client', 'topic-2'))

        const result = await migrateWalletConnect(
            [
                buildSession(),
                buildSession({
                    clientId: 'client-3',
                    sessionMetaJson: JSON.stringify({
                        bridge: 'https://bridge.walletconnect.org',
                        key: 'k',
                        topic: 'topic-2',
                        version: '1',
                    }),
                }),
            ],
            'algorand',
        )

        expect(result).toEqual({ imported: 0, skipped: 2 })
        expect(await listConnections()).toHaveLength(2)
    })

    it('does not import the same session twice within one batch', async () => {
        const result = await migrateWalletConnect(
            [buildSession(), buildSession()],
            'algorand',
        )

        expect(result).toEqual({ imported: 1, skipped: 1 })
        expect(await listConnections()).toHaveLength(1)
    })

    it('malformed sessionMetaJson skips that session without aborting the batch', async () => {
        const result = await migrateWalletConnect(
            [
                buildSession({ sessionMetaJson: 'not-json{{' }),
                buildSession({
                    clientId: 'client-2',
                    sessionMetaJson: JSON.stringify({
                        bridge: 'https://bridge.walletconnect.org',
                        key: 'k2',
                        topic: 'topic-2',
                        version: '1',
                    }),
                }),
            ],
            'algorand',
        )

        expect(result).toEqual({ imported: 1, skipped: 1 })
        expect(await listConnections()).toHaveLength(1)
    })

    it('appends imports alongside pre-existing connections', async () => {
        const store = getProvider().connections.store
        await store.upsert({
            id: 'pre-existing',
            kind: 'walletconnect-v1',
            name: 'Pre-existing',
            peer: { name: 'Pre-existing' },
            accounts: [],
            status: 'active',
            createdAt: 0,
            lastActiveAt: 0,
            metadata: { handshakeTopic: 'pre-topic' },
        })

        await migrateWalletConnect([buildSession()], 'algorand')

        const written = await listConnections()
        expect(written).toHaveLength(2)
        expect(written.map(c => c.id)).toEqual(
            expect.arrayContaining(['pre-existing', 'client-1']),
        )
    })

    it('skips a session whose account did not migrate', async () => {
        accountsState.accounts = []

        const result = await migrateWalletConnect([buildSession()], 'algorand')

        expect(result).toEqual({ imported: 0, skipped: 1 })
        expect(await listConnections()).toHaveLength(0)
    })

    it('skips the un-migrated session but imports the migrated one', async () => {
        accountsState.accounts = [watchAccount('APPROVED_ADDR')]

        const result = await migrateWalletConnect(
            [
                buildSession({
                    clientId: 'client-missing',
                    approvedAccounts: ['NOT_MIGRATED_ADDR'],
                    sessionMetaJson: JSON.stringify({
                        bridge: 'https://bridge.walletconnect.org',
                        key: 'k',
                        topic: 'topic-missing',
                        version: '1',
                    }),
                }),
                buildSession(),
            ],
            'algorand',
        )

        expect(result).toEqual({ imported: 1, skipped: 1 })
        const written = await listConnections()
        expect(written).toHaveLength(1)
        expect(written[0].id).toBe('client-1')
    })

    it('returns zeros and writes nothing for an empty input', async () => {
        const result = await migrateWalletConnect([], 'algorand')

        expect(result).toEqual({ imported: 0, skipped: 0 })
        expect(await listConnections()).toHaveLength(0)
    })

    it('carries handshakeId across so the replay guard recognises the approved handshake', async () => {
        await migrateWalletConnect(
            [buildSession({ handshakeId: 42 })],
            'algorand',
        )

        const written = await listConnections()
        expect(written[0].metadata?.handshakeId).toBe(42)
    })

    it('commits through an injected session-key store instead of the keystore', async () => {
        const injected = {
            commit: vi.fn(
                async (clientId: string, _key: string) =>
                    `injected:${clientId}`,
            ),
            has: vi.fn(() => false),
            read: vi.fn(async () => null),
            remove: vi.fn(async () => {}),
        }

        await migrateWalletConnect([buildSession()], 'algorand', {
            sessionKeys: injected,
        })

        expect(injected.commit).toHaveBeenCalledWith('client-1', 'current-key')
        expect(keystoreCommit).not.toHaveBeenCalled()
        const written = await listConnections()
        expect(written[0].secretRef).toBe('injected:client-1')
    })

    it('writes the session key to the keystore, never into the record', async () => {
        await migrateWalletConnect(
            [buildSession({ currentKey: 'secret-key' })],
            'algorand',
        )

        const records = await listConnections()
        expect(JSON.stringify(records)).not.toContain('secret-key')
        expect(records[0].secretRef).toBe(`wc1-session-key:${records[0].id}`)
    })

    // A resolved call is stamped complete by the migration runner and never
    // retried, so a write failure folded into `skipped` loses the session.
    it('rejects rather than silently counting a genuine session-key commit failure as skipped', async () => {
        keystoreCommit.mockRejectedValueOnce(new Error('keystore write failed'))

        await expect(
            migrateWalletConnect([buildSession()], 'algorand'),
        ).rejects.toThrow('keystore write failed')

        // Never written — safe for the next run to retry from scratch.
        expect(await listConnections()).toHaveLength(0)
    })

    it('rejects when store.upsert fails after the session key was already committed', async () => {
        connectionsStorage.setItem = vi.fn(() => {
            throw new Error('storage full')
        })

        await expect(
            migrateWalletConnect([buildSession()], 'algorand'),
        ).rejects.toThrow('storage full')

        // The key was committed before the write failed — proving the
        // record is genuinely at risk of being orphaned if this were
        // swallowed instead of rethrown.
        expect(keystoreCommit).toHaveBeenCalledWith('client-1', 'current-key')
    })

    it('keeps attempting the rest of the batch after one session fails, then rejects', async () => {
        keystoreCommit.mockImplementation(async (clientId: string) => {
            if (clientId === 'client-1') {
                throw new Error('boom')
            }
            return `wc1-session-key:${clientId}`
        })

        await expect(
            migrateWalletConnect(
                [
                    buildSession(),
                    buildSession({
                        clientId: 'client-2',
                        sessionMetaJson: JSON.stringify({
                            bridge: 'https://bridge.walletconnect.org',
                            key: 'k2',
                            topic: 'topic-2',
                            version: '1',
                        }),
                    }),
                ],
                'algorand',
            ),
        ).rejects.toThrow('boom')

        // 'client-2' was still attempted and written despite 'client-1'
        // failing first — one bad session must not strand the rest.
        const written = await listConnections()
        expect(written.map(c => c.id)).toEqual(['client-2'])
    })

    describe('when an account failed to import', () => {
        const sessionFor = (clientId: string, ...approvedAccounts: string[]) =>
            buildSession({
                clientId,
                approvedAccounts,
                sessionMetaJson: JSON.stringify({
                    bridge: 'https://bridge.walletconnect.org',
                    key: 'handshake-key',
                    topic: `topic-${clientId}`,
                }),
            })
        const sessions = [
            sessionFor('ready', 'APPROVED_ADDR'),
            sessionFor('shared', 'APPROVED_ADDR', 'FAILED_ADDR'),
            sessionFor('never', 'FAILED_ADDR', 'UNKNOWN_ADDR'),
        ]

        it('names the sessions that only wait for that account', async () => {
            const result = await migrateWalletConnect(sessions, 'algorand', {
                failedAddresses: ['FAILED_ADDR'],
            })

            expect(result).toEqual({
                imported: 1,
                skipped: 2,
                waiting: ['shared'],
            })
        })

        it('imports only those on the retry, not one the user has ended since', async () => {
            accountsState.accounts = [
                watchAccount('APPROVED_ADDR'),
                watchAccount('FAILED_ADDR'),
            ]

            const result = await migrateWalletConnect(sessions, 'algorand', {
                onlyClientIds: ['shared'],
            })

            expect(result).toEqual({ imported: 1, skipped: 2 })
            expect((await listConnections()).map(({ id }) => id)).toEqual([
                'shared',
            ])
        })
    })
})
