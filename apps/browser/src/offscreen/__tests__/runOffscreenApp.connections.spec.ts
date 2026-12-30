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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { seedNativeAssets } from '@perawallet/wallet-core-assets'
import { initializeDatabase } from '@perawallet/wallet-core-database'
import type { ConnectionsHostDeps } from '../connections/connectionsHost'

type TestAccount = WalletAccount

const watchAccount = (address: string): TestAccount => ({
    id: address,
    name: address,
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

// Every dependency below is captured through `vi.hoisted` so the mock
// factories (which vitest hoists above these imports) and the assertions
// in each test share the same function identities.
const {
    startConnectionsHost,
    handleControlMessage,
    onConnectionsControlMessage,
    onLocalStorageKeyChanged,
    sendConnectionApprovalRequest,
    broadcastConnectionsEvent,
    accountsGetState,
    endDatabaseSessionsOnWipe,
    followWipeInProgress,
    networkGetState,
    connectionStore,
    keyValueStorage,
    registry,
    createConnectionRegistry,
    bootConnections,
    v1Handler,
    createWalletConnectV1Handler,
    sessionKeys,
    createStorageSessionKeyStore,
    importLegacyConnections,
    canSignWith,
    getCustomNetworkConfig,
    dappTransport,
    createChromeDappTransport,
    dappHandler,
    createDappConnectionHandler,
    eip1193Handler,
    createEip1193ConnectionHandler,
    watchWalletNotices,
    watchLockNotices,
    lockState,
    createOffscreenLockState,
    chainCapabilities,
    clearLegacyDappPermissions,
    registerChainAdapters,
    initializeSyncService,
    startOffscreenKvAuth,
} = vi.hoisted(() => {
    const handleControlMessage = vi.fn()
    const registry = { register: vi.fn() }
    const v1Handler = { kind: 'walletconnect-v1' }
    const sessionKeys = { commit: vi.fn() }
    const dappTransport = { onRequest: vi.fn(), notify: vi.fn() }
    const dappHandler = { kind: 'dapp' }
    const eip1193Handler = { kind: 'dapp-eip1193' }
    const lockState = {
        isLocked: vi.fn(() => false),
        subscribe: vi.fn(() => () => {}),
        ready: Promise.resolve<boolean | undefined>(false),
    }
    return {
        startConnectionsHost: vi.fn((_deps: ConnectionsHostDeps) => ({
            handleControlMessage,
        })),
        handleControlMessage,
        onConnectionsControlMessage: vi.fn(),
        onLocalStorageKeyChanged: vi.fn(),
        sendConnectionApprovalRequest: vi.fn(),
        broadcastConnectionsEvent: vi.fn(),
        accountsGetState: vi.fn(),
        endDatabaseSessionsOnWipe: vi.fn(),
        followWipeInProgress: vi.fn(),
        networkGetState: vi.fn(),
        connectionStore: { list: vi.fn() },
        keyValueStorage: { getItem: vi.fn() },
        registry,
        createConnectionRegistry: vi.fn(() => registry),
        bootConnections: vi.fn(async (_options: unknown) => () => {}),
        v1Handler,
        createWalletConnectV1Handler: vi.fn((_options: unknown) => v1Handler),
        sessionKeys,
        createStorageSessionKeyStore: vi.fn(() => sessionKeys),
        importLegacyConnections: vi.fn(async () => ({
            imported: 0,
            skipped: 0,
        })),
        canSignWith: vi.fn(
            (
                _account: TestAccount,
                _accounts?: TestAccount[],
                _chainId?: string,
            ) => true,
        ),
        getCustomNetworkConfig: vi.fn(),
        dappTransport,
        createChromeDappTransport: vi.fn(
            (_options: { provider: string }) => dappTransport,
        ),
        dappHandler,
        createDappConnectionHandler: vi.fn((_options: unknown) => dappHandler),
        eip1193Handler,
        createEip1193ConnectionHandler: vi.fn(
            (_options: unknown) => eip1193Handler,
        ),
        watchWalletNotices: vi.fn(() => () => {}),
        watchLockNotices: vi.fn(
            (_registry: unknown, _isLockedNow: boolean, _subscribe: unknown) =>
                () => {},
        ),
        lockState,
        createOffscreenLockState: vi.fn(() => lockState),
        chainCapabilities: vi.fn((_chainId: string) => ({ dappConnect: true })),
        clearLegacyDappPermissions: vi.fn(async () => {}),
        registerChainAdapters: vi.fn(),
        initializeSyncService: vi.fn(),
        startOffscreenKvAuth: vi.fn(async (_lockState: unknown) => () => {}),
    }
})

vi.mock('../connections/connectionsHost', () => ({ startConnectionsHost }))
vi.mock('../kvAuth', () => ({ startOffscreenKvAuth }))

vi.mock('@perawallet/wallet-core-browser-runtime', () => ({
    createChromeDappTransport,
    createOffscreenLockState,
    onLocalStorageKeyChanged,
    onConnectionsControlMessage,
    sendConnectionApprovalRequest,
    broadcastConnectionsEvent,
}))
vi.mock('@perawallet/wallet-extension-platform-chrome', () => ({
    startDatabaseHost: vi.fn(() => ({ setReady: vi.fn() })),
    isSqlStatementTimeout: vi.fn(() => false),
}))
vi.mock('../worker-executor', () => ({
    createWorkerExecutor: vi.fn(() => ({ onDeath: vi.fn() })),
}))
vi.mock('@perawallet/wallet-extension-platform-driver', () => ({
    getPlatformServices: vi.fn(() => ({ database: {} })),
}))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        connections: { store: connectionStore },
        keyValueStorage,
        chains: {
            has: (chainId: string) => chainId !== 'unregistered',
            capabilities: chainCapabilities,
        },
    }),
    // Never settles: this context registers no engine key source, so a boot
    // that awaited the keystore would strand the database host with it.
    getKeystore: () => ({ ready: new Promise<void>(() => {}) }),
}))
vi.mock('@perawallet/wallet-core-database', () => ({
    getDatabase: vi.fn(),
    initializeDatabase: vi.fn().mockResolvedValue(undefined),
}))
// `initializeSyncService` is mocked below, so the query client only needs to
// be some object; the real module drags several packages into the graph.
vi.mock('@providers/queryClient', () => ({ queryClient: {} }))
vi.mock('@perawallet/wallet-core-assets', () => ({
    seedNativeAssets: vi.fn().mockResolvedValue(undefined),
}))
vi.mock('@perawallet/wallet-core-background', () => ({
    createSyncStorePorts: vi.fn(() => ({})),
    getSyncService: vi.fn(() => ({ start: vi.fn() })),
    initializeSyncService,
    useSyncCursorStore: {
        getState: () => ({ resetState: vi.fn() }),
        persist: { rehydrate: vi.fn() },
    },
}))
// The stores are only read through `.getState()` or stashed for
// `.persist.rehydrate()`, so the app-wide selector-hook mocks are replaced
// with the accessor shape these deps rely on.
vi.mock('@perawallet/wallet-core-accounts', () => ({
    endDatabaseSessionsOnWipe,
    followWipeInProgress,
    WIPE_IN_PROGRESS_KEY: 'wipe-in-progress',
    canSignWith,
    chainAccountOf: (
        account: TestAccount,
        chainId: keyof TestAccount['chains'],
    ) => account.chains[chainId],
    // Mirrors the real helper over this spec's own account fixtures.
    signingAccountAddressesOn: (chainId: keyof TestAccount['chains']) => {
        const { accounts } = accountsGetState() as { accounts: TestAccount[] }
        return accounts.flatMap(account => {
            const address = account.chains[chainId]?.address
            return address && canSignWith(account, accounts, chainId)
                ? [
                      {
                          address,
                          name: (account as { name?: string }).name ?? address,
                      },
                  ]
                : []
        })
    },
    useAccountsStore: {
        getState: accountsGetState,
        persist: { rehydrate: vi.fn() },
    },
}))
vi.mock('@perawallet/wallet-core-chain-algorand/blockchain', () => ({
    getCustomNetworkConfig,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useNetworkStore: {
        getState: networkGetState,
        persist: { rehydrate: vi.fn() },
    },
    getSelectedScope: (chainId: string) => ({
        chainId,
        networkId: networkGetState().mode === 'live' ? 'mainnet' : 'testnet',
    }),
}))
const siteSafety = vi.hoisted(() => ({
    assessSiteSafety: vi.fn(),
    startPhishingListRefresh: vi.fn(() => () => {}),
}))
vi.mock('@perawallet/wallet-core-site-safety', () => siteSafety)
vi.mock('@perawallet/wallet-core-dapp', () => ({
    createDappConnectionHandler,
    createEip1193ConnectionHandler,
    clearLegacyDappPermissions,
}))
vi.mock('@perawallet/wallet-core-chain-algorand', () => ({
    ALGORAND_CHAIN_ID: 'algorand',
}))
vi.mock('@perawallet/wallet-core-connections', () => ({
    createConnectionRegistry,
    bootConnections,
    isConnectionRevokedForAccountRemoval: () => false,
    waitForAccountsHydration: async () => {},
    watchWalletNotices,
    watchLockNotices,
}))
vi.mock('@perawallet/wallet-core-walletconnect', () => ({
    createWalletConnectV1Handler,
    createStorageSessionKeyStore,
    importLegacyConnections,
}))

const chromeStorageLocal = { get: vi.fn(), remove: vi.fn() }

describe('runOffscreenApp connections wiring', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.stubGlobal('Worker', vi.fn())
        // The dapp legacy importer reads the SW-proxied storage shim.
        vi.stubGlobal('chrome', { storage: { local: chromeStorageLocal } })
        accountsGetState.mockReturnValue({
            accounts: [
                watchAccount('ADDR1'),
                watchAccount('ADDR2'),
                // Held only on another chain, so never offered or known here.
                {
                    id: 'eth-only',
                    custody: { kind: 'watch' },
                    chains: { ethereum: { address: '0xETH' } },
                },
            ],
        })
        networkGetState.mockReturnValue({ mode: 'live' })
        getCustomNetworkConfig.mockReturnValue({
            genesisHash: 'custom-genesis',
        })
        canSignWith.mockReturnValue(true)
    })

    const submitSignedTransactions = vi.fn(async () => ['0xh'])

    const boot = async (
        onDatabaseReset: () => Promise<void> = vi
            .fn()
            .mockResolvedValue(undefined),
    ) => {
        const { runOffscreenApp } = await import('../runOffscreenApp')
        await runOffscreenApp({
            registerChainAdapters,
            onDatabaseReset,
            submitSignedTransactions,
        })
    }

    it('migrates with a recovery that hands a database reset to the web shell', async () => {
        const onDatabaseReset = vi.fn().mockResolvedValue(undefined)

        await boot(onDatabaseReset)
        const [, options] = vi.mocked(initializeDatabase).mock.calls[0] ?? []
        await options?.recovery?.onReset('0008_scope_key_network')

        expect(onDatabaseReset).toHaveBeenCalledOnce()
    })

    it('builds the registry on the provider store and registers the v1 handler with the storage-backed key store', async () => {
        await boot()

        expect(createConnectionRegistry).toHaveBeenCalledWith({
            store: connectionStore,
        })
        expect(createStorageSessionKeyStore).toHaveBeenCalledWith(
            keyValueStorage,
        )
        expect(createWalletConnectV1Handler).toHaveBeenCalledWith({
            chainId: 'algorand',
            getNetworkId: expect.any(Function),
            sessionKeys,
            restoreWhen: expect.any(Function),
            shouldRevokeForAccountRemoval: expect.any(Function),
        })
        expect(registry.register).toHaveBeenCalledWith(v1Handler)
    })

    it('registers the dapp handler over the chrome transport', async () => {
        await boot()

        expect(registry.register).toHaveBeenCalledWith(dappHandler)
        const options = createDappConnectionHandler.mock.calls[0]?.[0] as {
            transport: unknown
            chainId: string
            getNetworkId: (chainId: string) => string
            getCustomNetworkGenesisHash: () => string | undefined
        }
        expect(options.transport).toBe(dappTransport)
        expect(createChromeDappTransport).toHaveBeenCalledWith({
            provider: 'pera',
        })
        expect(options.chainId).toBe('algorand')
        expect(options.getNetworkId('algorand')).toBe('mainnet')
        expect(options.getCustomNetworkGenesisHash()).toBe('custom-genesis')
    })

    it('follows a wipe another page starts', async () => {
        await boot()
        const [, onChanged] = onLocalStorageKeyChanged.mock.calls.find(
            ([keys]) => (keys as string[]).includes('kv:wipe-in-progress'),
        ) as [string[], (key: string) => void]
        expect(followWipeInProgress).not.toHaveBeenCalled()

        onChanged('kv:wipe-in-progress')

        expect(followWipeInProgress).toHaveBeenCalledOnce()
    })

    it('refuses late database writes once another page has removed every account', async () => {
        await boot()

        expect(endDatabaseSessionsOnWipe).toHaveBeenCalledOnce()
    })

    it('keeps the phishing lists fresh from this long-lived context', async () => {
        await boot()

        expect(siteSafety.startPhishingListRefresh).toHaveBeenCalledOnce()
    })

    it('hands both dApp handlers the site-safety warning for an origin', async () => {
        await boot()
        const siteWarningOfHandler = (handler: {
            mock: { calls: unknown[][] }
        }) => {
            const [options] = handler.mock.calls[0] ?? []
            return (
                options as {
                    siteWarningOf: (origin: string) => Promise<string>
                }
            ).siteWarningOf
        }

        siteSafety.assessSiteSafety.mockResolvedValue({
            kind: 'look-alike',
            host: 'uniswap-app.org',
            imitates: { name: 'Uniswap', domain: 'uniswap.org' },
        })
        expect(
            await siteWarningOfHandler(createDappConnectionHandler)(
                'https://uniswap-app.org',
            ),
        ).toBe('look-alike')
        expect(siteSafety.assessSiteSafety).toHaveBeenCalledWith({
            urls: ['https://uniswap-app.org'],
        })

        siteSafety.assessSiteSafety.mockResolvedValue({
            kind: 'unchecked',
            host: 'uniswap.org',
        })
        expect(
            await siteWarningOfHandler(createDappConnectionHandler)(
                'https://uniswap.org',
            ),
        ).toBe('unchecked')

        siteSafety.assessSiteSafety.mockResolvedValue({ kind: 'clear' })
        expect(
            await siteWarningOfHandler(createEip1193ConnectionHandler)(
                'https://uniswap.org',
            ),
        ).toBe('clear')
    })

    it('registers the chains once, before the database is seeded, sync starts and either handler is built', async () => {
        await boot()

        expect(registerChainAdapters).toHaveBeenCalledOnce()
        const [registeredAt] = registerChainAdapters.mock.invocationCallOrder
        expect(registeredAt).toBeLessThan(
            vi.mocked(initializeDatabase).mock.invocationCallOrder[0],
        )
        expect(registeredAt).toBeLessThan(
            vi.mocked(seedNativeAssets).mock.invocationCallOrder[0],
        )
        expect(registeredAt).toBeLessThan(
            initializeSyncService.mock.invocationCallOrder[0],
        )
        expect(registeredAt).toBeLessThan(
            createWalletConnectV1Handler.mock.invocationCallOrder[0],
        )
        expect(registeredAt).toBeLessThan(
            createDappConnectionHandler.mock.invocationCallOrder[0],
        )
    })

    it('authenticates the stores against the mirrored lock state before sync starts', async () => {
        await boot()

        expect(startOffscreenKvAuth).toHaveBeenCalledWith(lockState)
        expect(startOffscreenKvAuth.mock.invocationCallOrder[0]).toBeLessThan(
            initializeSyncService.mock.invocationCallOrder[0] ?? Infinity,
        )
    })

    it('offers the dapp handler only the accounts the wallet can sign with', async () => {
        canSignWith.mockImplementation(
            (account: TestAccount) => account.id === 'ADDR1',
        )
        await boot()

        const options = createDappConnectionHandler.mock.calls[0]?.[0] as {
            getAccounts: () => { address: string; name: string }[]
        }
        expect(options.getAccounts()).toEqual([
            { address: 'ADDR1', name: 'ADDR1' },
        ])
    })

    it('registers the EIP-1193 handler over its own tagged transport, gated per chain', async () => {
        chainCapabilities.mockImplementation((chainId: string) => ({
            dappConnect: chainId !== 'base',
        }))
        canSignWith.mockImplementation(
            (account: TestAccount) => account.id !== 'ADDR1',
        )
        await boot()

        expect(registry.register).toHaveBeenCalledWith(eip1193Handler)
        expect(createChromeDappTransport).toHaveBeenCalledWith({
            provider: 'eip1193',
        })
        const options = createEip1193ConnectionHandler.mock.calls[0]?.[0] as {
            transport: unknown
            getNetworkId: (chainId: string) => string
            isDappConnectEnabled: (chainId: string) => boolean
            getAccounts: (chainId: string) => { address: string }[]
        }
        expect(options.transport).toBe(dappTransport)
        expect(options.getNetworkId('ethereum')).toBe('mainnet')
        expect(options.isDappConnectEnabled('ethereum')).toBe(true)
        expect(options.isDappConnectEnabled('base')).toBe(false)
        expect(options.isDappConnectEnabled('unregistered')).toBe(false)
        expect(options.getAccounts('ethereum')).toEqual([
            { address: '0xETH', name: '0xETH' },
        ])
        // ADDR1 holds an Algorand entry only and can't sign anyway.
        expect(options.getAccounts('algorand')).toEqual([
            { address: 'ADDR2', name: 'ADDR2' },
        ])
    })

    it('feeds wallet notices to the registry once it has booted', async () => {
        await boot()

        expect(watchWalletNotices).toHaveBeenCalledWith(registry)
        expect(bootConnections.mock.invocationCallOrder[0]).toBeLessThan(
            watchWalletNotices.mock.invocationCallOrder[0] ?? 0,
        )
    })

    it('hands both dApp handlers the mirrored lock state and announces its changes once seeded', async () => {
        await boot()

        const dappOptions = createDappConnectionHandler.mock.calls[0]?.[0] as {
            isWalletLocked: unknown
        }
        const eip1193Options = createEip1193ConnectionHandler.mock
            .calls[0]?.[0] as { isWalletLocked: unknown }
        expect(dappOptions.isWalletLocked).toBe(lockState.isLocked)
        expect(eip1193Options.isWalletLocked).toBe(lockState.isLocked)
        expect(watchLockNotices).toHaveBeenCalledWith(
            registry,
            false,
            lockState.subscribe,
        )
    })

    it("reads the v1 handler's network id off the network store", async () => {
        await boot()

        const options = createWalletConnectV1Handler.mock.calls[0]?.[0] as {
            chainId: string
            getNetworkId: (chainId: string) => string
        }
        expect(options.getNetworkId(options.chainId)).toBe('mainnet')
    })

    it('starts the host with the browser-runtime senders and subscribes the control handler', async () => {
        await boot()

        expect(startConnectionsHost).toHaveBeenCalledTimes(1)
        const deps = startConnectionsHost.mock
            .calls[0]?.[0] as ConnectionsHostDeps
        expect(deps.registry).toBe(registry)
        expect(deps.requestApproval).toBe(sendConnectionApprovalRequest)
        expect(deps.broadcastEvent).toBe(broadcastConnectionsEvent)
        expect(deps.submitSignedTransactions).toBe(submitSignedTransactions)
        expect(onConnectionsControlMessage).toHaveBeenCalledWith(
            handleControlMessage,
        )
    })

    it('wires the active network id and knownAddresses to the real store accessors', async () => {
        await boot()

        const deps = startConnectionsHost.mock
            .calls[0]?.[0] as ConnectionsHostDeps
        expect(deps.activeNetworkId()).toBe('mainnet')
        expect(deps.knownAddresses(['algorand'])).toEqual(['ADDR1', 'ADDR2'])
        expect(deps.knownAddresses(['ethereum'])).toEqual(['0xETH'])
    })

    // The offscreen document has no vault: boot must not wait on a keystore,
    // and the legacy import must move keys into the same storage-backed store
    // the handler reads from.
    it('boots the registry without a keystore and imports legacy sessions into the storage key store', async () => {
        await boot()

        expect(bootConnections).toHaveBeenCalledWith({
            registry,
            store: connectionStore,
            keystoreReady: expect.any(Promise),
            importLegacy: expect.any(Function),
        })
        const options = bootConnections.mock.calls[0]?.[0] as {
            keystoreReady: Promise<unknown>
            importLegacy: () => Promise<unknown>
        }
        await expect(options.keystoreReady).resolves.toBeUndefined()
        await options.importLegacy()
        expect(importLegacyConnections).toHaveBeenCalledWith({
            storage: keyValueStorage,
            store: connectionStore,
            sessionKeys,
        })
        expect(clearLegacyDappPermissions).toHaveBeenCalledWith(
            chromeStorageLocal,
        )
    })

    it('still clears legacy dApp permissions when the WalletConnect import throws', async () => {
        importLegacyConnections.mockRejectedValueOnce(new Error('bad record'))
        await boot()

        const options = bootConnections.mock.calls[0]?.[0] as {
            importLegacy: () => Promise<unknown>
        }
        await expect(options.importLegacy()).resolves.toBeUndefined()
        expect(clearLegacyDappPermissions).toHaveBeenCalledTimes(1)
    })

    it('subscribes the control handler only once the registry is live', async () => {
        // The registry refuses a `pair` it cannot route. Answered with that
        // error, `sendConnectionsControlMessage` stops retrying and the
        // pairing is lost; unanswered, its retry budget carries the command
        // across the boot window — which is what that budget is for.
        await boot()

        const subscribeOrder =
            onConnectionsControlMessage.mock.invocationCallOrder[0]
        const bootOrder = bootConnections.mock.invocationCallOrder[0]
        expect(bootOrder).toBeLessThan(subscribeOrder ?? 0)
    })

    it('no longer rehydrates the legacy wallet-connect store across contexts', async () => {
        await boot()

        const keys = onLocalStorageKeyChanged.mock.calls[0]?.[0] as string[]
        expect(keys).not.toContain('kv:wallet-connect-store')
        expect(keys).toEqual(
            expect.arrayContaining(['kv:accounts-store', 'kv:network-store']),
        )
    })

    it('boots without awaiting keystore.ready', async () => {
        const { runOffscreenApp } = await import('../runOffscreenApp')

        await expect(
            runOffscreenApp({
                registerChainAdapters,
                onDatabaseReset: vi.fn().mockResolvedValue(undefined),
                submitSignedTransactions,
            }),
        ).resolves.toBeUndefined()
    })
})
