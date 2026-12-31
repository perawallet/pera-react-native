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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// ─── module mocks (hoisted) ───────────────────────────────────────────────────

const {
    mockSyncBackup,
    mockPullBackupDeltas,
    mockDiscoverOwedChains,
    mockFetchManifestOrNull,
    mockDeleteFromBackup,
    mockMarkAccountForBackup,
    mockKeepAccountInBackup,
    mockHasBackupCredentials,
    mockWithBackupEncryptionKey,
    mockWithBackupItemKey,
    mockWithBackupAuthSecretKey,
    mockDeleteBackupKeys,
    mockConnect,
    mockDisconnect,
    socketParams,
    mockSetSyncState,
    mockSetIsSyncing,
    mockSetBusyItems,
    mockResetSyncActivity,
    mockResetCloudBackup,
    mockResetSyncState,
    storedSyncState,
    storedDeviceId,
    accountsState,
    accountsListeners,
    contactsState,
    contactsListeners,
} = vi.hoisted(() => ({
    mockSyncBackup: vi.fn(),
    mockPullBackupDeltas: vi.fn(),
    mockDiscoverOwedChains: vi.fn(
        async (_accounts: unknown, _isStopped: () => boolean) => undefined,
    ),
    mockFetchManifestOrNull: vi.fn(),
    mockDeleteFromBackup: vi.fn(({ state }: { state: unknown }) => ({
        state,
        keys: [],
    })),
    mockMarkAccountForBackup: vi.fn((state: unknown) => state),
    mockKeepAccountInBackup: vi.fn((state: object, address: string) => ({
        ...state,
        keptAddress: address,
    })),
    mockHasBackupCredentials: vi.fn(() => true),
    mockWithBackupEncryptionKey: vi.fn(
        async (fn: (key: Uint8Array) => unknown) => fn(new Uint8Array(32)),
    ),
    mockWithBackupItemKey: vi.fn(async (fn: (key: Uint8Array) => unknown) =>
        fn(new Uint8Array(32).fill(1)),
    ),
    mockWithBackupAuthSecretKey: vi.fn(
        async (fn: (key: Uint8Array) => unknown) => fn(new Uint8Array(64)),
    ),
    mockDeleteBackupKeys: vi.fn(async () => undefined),
    mockConnect: vi.fn(async () => undefined),
    mockDisconnect: vi.fn(),
    socketParams: {
        current: null as { onEvent: (event: unknown) => void } | null,
    },
    mockSetSyncState: vi.fn(),
    mockSetIsSyncing: vi.fn(),
    mockSetBusyItems: vi.fn(),
    mockResetSyncActivity: vi.fn(),
    mockResetCloudBackup: vi.fn(),
    mockResetSyncState: vi.fn(),
    storedSyncState: { current: null as unknown },
    storedDeviceId: { current: null as string | null },
    accountsState: { current: [] as WalletAccount[], isTrusted: true },
    accountsListeners: {
        current: [] as ((accounts: unknown[]) => void)[],
    },
    contactsState: {
        current: [] as { addresses: { algorand?: string }; name: string }[],
    },
    contactsListeners: {
        current: [] as ((contacts: unknown[]) => void)[],
    },
}))

vi.mock('../syncBackup', () => ({ syncBackup: mockSyncBackup }))
vi.mock('../pullBackupDeltas', () => ({
    pullBackupDeltas: mockPullBackupDeltas,
}))
vi.mock('../discoverOwedChains', () => ({
    discoverOwedChains: mockDiscoverOwedChains,
}))
vi.mock('../rebuildFromManifest', () => ({
    fetchManifestOrNull: mockFetchManifestOrNull,
}))
// Stubbed like syncBackup above: the real module reaches the API schemas and
// the item cipher, neither of which this spec stands up.
vi.mock('../reviewActions', () => ({
    reviewActionDeps: (deps: unknown) => deps,
    markAccountForBackup: mockMarkAccountForBackup,
    markPasskeyForBackup: (state: unknown) => state,
    importFromBackup: ({ state }: { state: unknown }) => ({
        state,
        summary: { imported: 1, skippedDuplicate: 0, failed: [] },
    }),
    deleteFromBackup: mockDeleteFromBackup,
    keepAccountInBackup: mockKeepAccountInBackup,
}))

vi.mock('../../credentials/keyStorage', () => ({
    hasBackupCredentials: mockHasBackupCredentials,
    withBackupEncryptionKey: mockWithBackupEncryptionKey,
    withBackupItemKey: mockWithBackupItemKey,
    withBackupAuthSecretKey: mockWithBackupAuthSecretKey,
    deleteBackupKeys: mockDeleteBackupKeys,
}))

vi.mock('../webSocketClient', () => ({
    BackupWebSocketClient: class MockBackupWebSocketClient {
        connect = mockConnect
        disconnect = mockDisconnect
        constructor(params: { onEvent: (event: unknown) => void }) {
            socketParams.current = params
        }
    },
}))

vi.mock('@perawallet/wallet-core-device', () => ({
    useDeviceStore: {
        getState: () => ({
            deviceIDs: new Map([['algorand/mainnet', 'dev-id']]),
        }),
    },
    deviceIdForDeployment: (
        state: { deviceIDs: Map<string, string | null> },
        deployment: string,
    ) =>
        state.deviceIDs.get(
            deployment === 'live' ? 'algorand/mainnet' : 'algorand/testnet',
        ) ?? null,
}))

vi.mock('../../store', () => ({
    // Mirrors the real rule against the two fixtures above; the rule itself is
    // covered in the resolver's own spec.
    resolveBackupDeviceId: () => storedDeviceId.current ?? 'dev-id',
    useCloudBackupStore: {
        getState: () => ({
            backupId: 'backup-123',
            deviceId: storedDeviceId.current,
            resetState: mockResetCloudBackup,
        }),
    },
    useBackupSyncStateStore: {
        getState: () => ({
            syncState: storedSyncState.current,
            setSyncState: mockSetSyncState,
            resetState: mockResetSyncState,
        }),
    },
    useBackupSyncActivityStore: {
        getState: () => ({
            setIsSyncing: mockSetIsSyncing,
            setBusyItems: mockSetBusyItems,
            resetState: mockResetSyncActivity,
        }),
    },
}))

// Empty stubs keep the real store packages out of the module graph; the
// manager reaches their state only through the injected sources.
vi.mock('@perawallet/wallet-core-accounts', () => ({
    hasCustody: (account: WalletAccount, kind: string) =>
        account.custody.kind === kind,
    isAccountsStoreTrustedForDeletion: () => accountsState.isTrusted,
}))
// The contact record builder lists a contact's addresses in family order.
vi.mock('@perawallet/wallet-core-contacts', () => ({
    contactAddressEntries: (addresses: Record<string, string | undefined>) =>
        ['algorand', 'evm'].flatMap(family => {
            const address = addresses[family]
            return address ? [{ family, address }] : []
        }),
}))

vi.mock('@perawallet/wallet-core-config', () => ({
    config: { backupBaseUrl: 'https://backup.example.com' },
}))

// Partial: the item-key hasher reaches the real `bytesToHex` at call time.
vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { warn: vi.fn(), info: vi.fn() },
}))

// Partial: the api schemas reachable through the review actions read the real
// BackupItemType / BackupItemStatus enums at module load.
vi.mock('../../models', async importOriginal => ({
    ...(await importOriginal<typeof import('../../models')>()),
    createEmptySyncState: (backupId: string) => ({
        backupId,
        lastSyncResult: 'NONE',
        // Trimmed, but `items` stays: readers index it without guarding.
        items: {},
    }),
}))

vi.mock('../../crypto/buildBackupWebSocketToken', () => ({
    buildBackupWebSocketToken: vi.fn(),
}))

// ─── import after mocks ───────────────────────────────────────────────────────

import {
    BackupSyncManager,
    initializeBackupSyncManager,
    getBackupSyncManager,
} from '../backupSyncManager'
import {
    BackupItemStatus,
    accountItemKey,
    accountRecordItemKey,
    createEmptySyncState,
    passkeyItemKey,
    secretsItemKey,
    type SyncItemState,
    type SyncState,
} from '../../models'
import { endDatabaseSessions } from '@perawallet/wallet-core-database'
import { PeraNetworkError, type Nullable } from '@perawallet/wallet-core-shared'
import { createItemKeyHasher } from '../../crypto/itemKeyHash'
import { BackupPushIncompleteError, BackupSyncAbortedError } from '../types'
import type { BackupSyncSources, BackupSyncStatePort } from '../types'
import type { BackupSettings } from '../../models'
import { TEST_SETTINGS } from './testSettings'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const watch = (address: string, name?: string): WalletAccount => ({
    id: address,
    ...(name !== undefined ? { name } : {}),
    custody: { kind: 'watch' },
    chains: { algorand: { address } },
})

const settingsState = { current: TEST_SETTINGS as BackupSettings }
const settingsListeners = { current: [] as (() => void)[] }

// Must match the key mockWithBackupItemKey hands the manager.
const hashAddress = createItemKeyHasher(new Uint8Array(32).fill(1))

// ─── helpers ─────────────────────────────────────────────────────────────────

const subscribeTo =
    <T>(listeners: { current: ((items: T[]) => void)[] }) =>
    (listener: (items: T[]) => void) => {
        listeners.current.push(listener)
        return () => {
            listeners.current = listeners.current.filter(
                entry => entry !== listener,
            )
        }
    }

const makeSources = (): BackupSyncSources => ({
    getDeployment: () => 'live',
    listAccounts: () => accountsState.current as never,
    subscribeAccounts: subscribeTo(accountsListeners as never),
    listContacts: () => contactsState.current as never,
    subscribeContacts: subscribeTo(contactsListeners as never),
    getSettings: () => settingsState.current,
    subscribeSettings: listener => {
        settingsListeners.current.push(listener)
        return () => {
            settingsListeners.current = settingsListeners.current.filter(
                entry => entry !== listener,
            )
        }
    },
    importSettings: vi.fn(),
    discoverChains: vi.fn(async () => []),
})

const makeDeps = () => ({
    chainId: 'algorand' as const,
    sources: makeSources(),
    importAccounts: vi.fn(async () => ({
        imported: 0,
        skippedDuplicate: 0,
        failed: [],
    })),
    importContacts: vi.fn(async () => ({ imported: 0, failed: [] })),
    resolveMnemonic: vi.fn(async () => null),
    resolveHd: vi.fn(async () => null),
    isLocked: vi.fn(() => false),
    listPasskeys: vi.fn(async () => []),
    importPasskeys: vi.fn(async () => ({
        imported: 0,
        skipped: [],
        failed: [],
    })),
    subscribePasskeyChanges: vi.fn(() => () => {}),
})

const PERIODIC_SYNC_MS = 5 * 60 * 1000

const holdNextSync = () => {
    const held = {
        deps: null as { isAborted: () => boolean } | null,
        release: () => {},
    }
    mockSyncBackup.mockImplementationOnce(
        (deps: { isAborted: () => boolean }) =>
            new Promise(resolve => {
                held.deps = deps
                held.release = () =>
                    resolve({
                        backupId: 'backup-123',
                        lastSyncResult: 'SUCCESS',
                    })
            }),
    )
    return held
}

const setSettings = (settings: BackupSettings) => {
    settingsState.current = settings
    for (const listener of [...settingsListeners.current]) listener()
}

const setAccounts = (accounts: WalletAccount[]) => {
    accountsState.current = accounts
    for (const listener of [...accountsListeners.current]) {
        listener(accounts)
    }
}

const setContacts = (
    contacts: { addresses: { algorand?: string }; name: string }[],
) => {
    contactsState.current = contacts
    for (const listener of [...contactsListeners.current]) {
        listener(contacts)
    }
}

// ─── tests ───────────────────────────────────────────────────────────────────

describe('BackupSyncManager', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        mockSyncBackup.mockResolvedValue({
            backupId: 'backup-123',
            lastSyncResult: 'SUCCESS',
        })
        mockPullBackupDeltas.mockResolvedValue({
            backupId: 'backup-123',
            lastSyncResult: 'SUCCESS',
        })
        mockHasBackupCredentials.mockReturnValue(true)
        storedSyncState.current = null
        storedDeviceId.current = null
        accountsState.current = []
        accountsListeners.current = []
        contactsState.current = []
        contactsListeners.current = []
        settingsState.current = TEST_SETTINGS
        settingsListeners.current = []
        mockWithBackupEncryptionKey.mockImplementation(
            async (fn: (key: Uint8Array) => unknown) => fn(new Uint8Array(32)),
        )
        mockWithBackupItemKey.mockImplementation(
            async (fn: (key: Uint8Array) => unknown) =>
                fn(new Uint8Array(32).fill(1)),
        )
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('start() with credentials calls syncBackup and connects WebSocket', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        expect(mockConnect).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('aborts an in-flight run once stop() lands', async () => {
        const held = holdNextSync()
        const mgr = new BackupSyncManager(makeDeps())
        const started = mgr.start()
        expect(held.deps?.isAborted()).toBe(false)

        mgr.stop()

        expect(held.deps?.isAborted()).toBe(true)
        held.release()
        await started
    })

    it('aborts an in-flight run once the app locks', async () => {
        const held = holdNextSync()
        const deps = makeDeps()
        const mgr = new BackupSyncManager(deps)
        const started = mgr.start()
        expect(held.deps?.isAborted()).toBe(false)

        deps.isLocked.mockReturnValue(true)

        expect(held.deps?.isAborted()).toBe(true)
        held.release()
        await started
        mgr.stop()
    })

    it('reads no key and runs no sync while the app is locked', async () => {
        const deps = makeDeps()
        deps.isLocked.mockReturnValue(true)
        const mgr = new BackupSyncManager(deps)

        await mgr.syncNow()

        expect(mockWithBackupEncryptionKey).not.toHaveBeenCalled()
        expect(mockSyncBackup).not.toHaveBeenCalled()
    })

    it('ignores a socket-driven pull while the app is locked', async () => {
        const deps = makeDeps()
        deps.isLocked.mockReturnValue(true)
        const mgr = new BackupSyncManager(deps)

        await mgr.handleSocketEvent({
            kind: 'itemsUpdated',
            fromSeq: 1,
            toSeq: 2,
        })

        expect(mockWithBackupEncryptionKey).not.toHaveBeenCalled()
        expect(mockPullBackupDeltas).not.toHaveBeenCalled()
    })

    it('keeps one socket and one interval when a restart lands during the initial sync', async () => {
        const held = holdNextSync()
        const mgr = new BackupSyncManager(makeDeps())
        const first = mgr.start()
        mgr.stop()
        await mgr.start()
        held.release()
        await first

        expect(mockConnect).toHaveBeenCalledTimes(1)
        mockSyncBackup.mockClear()
        await vi.advanceTimersByTimeAsync(PERIODIC_SYNC_MS)
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)

        mgr.stop()
        mockSyncBackup.mockClear()
        await vi.advanceTimersByTimeAsync(PERIODIC_SYNC_MS)
        expect(mockSyncBackup).not.toHaveBeenCalled()
    })

    it('records no failure for a run the stop aborted', async () => {
        mockSyncBackup.mockRejectedValue(new BackupSyncAbortedError())
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.start()

        expect(mockSetSyncState).not.toHaveBeenCalled()
        mgr.stop()
    })

    it('start() without credentials does not call syncBackup or connect', async () => {
        mockHasBackupCredentials.mockReturnValue(false)
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        expect(mockSyncBackup).not.toHaveBeenCalled()
        expect(mockConnect).not.toHaveBeenCalled()
    })

    it('signs requests with the device id the backup was registered with', async () => {
        storedDeviceId.current = 'registered-device'
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSyncBackup).toHaveBeenCalledWith(
            expect.objectContaining({ deviceId: 'registered-device' }),
            expect.anything(),
        )
    })

    it('falls back to the push device id for backups configured before one was stored', async () => {
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSyncBackup).toHaveBeenCalledWith(
            expect.objectContaining({ deviceId: 'dev-id' }),
            expect.anything(),
        )
    })

    it('threads listPasskeys/importPasskeys from deps through to syncBackup', async () => {
        const deps = makeDeps()
        const mgr = new BackupSyncManager(deps)

        await mgr.syncNow()

        expect(mockSyncBackup).toHaveBeenCalledWith(
            expect.objectContaining({
                listPasskeys: deps.listPasskeys,
                importPasskeys: deps.importPasskeys,
            }),
            expect.anything(),
        )
    })

    it('records FAILED when the first-ever sync throws', async () => {
        mockSyncBackup.mockRejectedValue(new Error('network down'))
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSetSyncState).toHaveBeenCalledWith(
            expect.objectContaining({ lastSyncResult: 'FAILED' }),
        )
    })

    describe('a sync that ends after it stamped the local edits', () => {
        const stamped = {
            backupId: 'backup-123',
            items: { 'accounts/A': { isDirty: true, localUpdatedAt: 10 } },
        }
        const failAfterStamping = (error: Error) =>
            mockSyncBackup.mockImplementationOnce(async deps => {
                deps.onEditsStamped(stamped)
                throw error
            })

        it('keeps the stamps when it fails', async () => {
            failAfterStamping(new Error('offline'))

            await new BackupSyncManager(makeDeps()).syncNow()

            expect(mockSetSyncState).toHaveBeenLastCalledWith({
                ...stamped,
                lastSyncResult: 'FAILED',
            })
        })

        it('keeps the stamps, and no failure, when it was stopped', async () => {
            failAfterStamping(new BackupSyncAbortedError())

            await new BackupSyncManager(makeDeps()).syncNow()

            expect(mockSetSyncState).toHaveBeenLastCalledWith(stamped)
        })
    })

    it('keeps what a part-way push landed when a later batch fails', async () => {
        const landed = {
            backupId: 'backup-123',
            lastSyncResult: 'SUCCESS',
            items: { 'accounts/A': { knownVer: 1, isDirty: false } },
        }
        mockSyncBackup.mockRejectedValueOnce(
            new BackupPushIncompleteError(
                landed as never,
                new Error('timeout'),
            ),
        )
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSetSyncState).toHaveBeenLastCalledWith({
            ...landed,
            lastSyncResult: 'FAILED',
        })
    })

    describe('suspend', () => {
        it('resolves only once the in-flight run has wound down', async () => {
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const running = mgr.syncNow()
            let settled = false

            const suspending = mgr.suspend().then(() => {
                settled = true
            })
            await vi.advanceTimersByTimeAsync(0)
            expect(held.deps?.isAborted()).toBe(true)
            expect(settled).toBe(false)

            held.release()
            await running
            await suspending
            expect(settled).toBe(true)
        })

        it('resume restarts a manager that was running', async () => {
            const mgr = new BackupSyncManager(makeDeps())
            await mgr.start()
            const resume = await mgr.suspend()
            mockSyncBackup.mockClear()

            await resume()

            expect(mockSyncBackup).toHaveBeenCalledTimes(1)
            mgr.stop()
        })

        it('syncs again on the next start when nothing resumed it', async () => {
            const mgr = new BackupSyncManager(makeDeps())
            await mgr.start()
            await mgr.suspend()
            mgr.stop()
            mockSyncBackup.mockClear()

            await mgr.start()

            expect(mockSyncBackup).toHaveBeenCalledTimes(1)
            expect(
                (
                    mockSyncBackup.mock.calls[0][0] as {
                        isAborted: () => boolean
                    }
                ).isAborted(),
            ).toBe(false)
            mgr.stop()
        })

        it('looks for the chains an earlier stop left out on the next start, even when the sync fails', async () => {
            const deps = makeDeps()
            const mgr = new BackupSyncManager(deps)
            mockSyncBackup.mockRejectedValueOnce(new Error('offline'))
            mockDiscoverOwedChains.mockClear()

            await mgr.start()

            expect(mockDiscoverOwedChains).toHaveBeenCalledOnce()
            const [accounts, isStopped] = mockDiscoverOwedChains.mock.calls[0]
            expect(accounts).toBe(deps.sources)
            expect(isStopped()).toBe(false)
            mgr.stop()
            expect(isStopped()).toBe(true)
        })

        it('resume leaves alone a manager the lifecycle stopped meanwhile', async () => {
            const mgr = new BackupSyncManager(makeDeps())
            await mgr.start()
            const resume = await mgr.suspend()
            mgr.stop()
            mockSyncBackup.mockClear()

            await resume()

            expect(mockSyncBackup).not.toHaveBeenCalled()
        })

        it('resume does not start a manager that was never running', async () => {
            const mgr = new BackupSyncManager(makeDeps())
            const resume = await mgr.suspend()

            await resume()

            expect(mockSyncBackup).not.toHaveBeenCalled()
        })

        it('records a keep at once instead of waiting out a running sync', async () => {
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const running = mgr.syncNow()

            expect(await mgr.keepAccountInBackup('ADDR')).toBe(true)
            expect(mockSyncBackup).toHaveBeenCalledTimes(1)

            held.release()
            await running
        })

        it('reapplies the keep over the state the running sync commits', async () => {
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const running = mgr.syncNow()
            await mgr.keepAccountInBackup('ADDR')

            held.release()
            await running

            expect(mockSetSyncState).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    lastSyncResult: 'SUCCESS',
                    keptAddress: 'ADDR',
                }),
            )
        })
    })

    it('publishes the syncing flag around a background sync', async () => {
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSetIsSyncing.mock.calls.map(call => call[0])).toEqual([
            true,
            false,
        ])
    })

    it('publishes the syncing flag around a socket-driven pull', async () => {
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.handleSocketEvent({
            kind: 'itemsUpdated',
            fromSeq: 1,
            toSeq: 2,
        })

        expect(mockSetIsSyncing.mock.calls.map(call => call[0])).toEqual([
            true,
            false,
        ])
    })

    it('clears the syncing flag when the sync throws', async () => {
        mockSyncBackup.mockRejectedValue(new Error('network down'))
        const mgr = new BackupSyncManager(makeDeps())

        await mgr.syncNow()

        expect(mockSetIsSyncing).toHaveBeenLastCalledWith(false)
    })

    it('handleSocketEvent itemsUpdated calls pullBackupDeltas', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.handleSocketEvent({
            kind: 'itemsUpdated',
            fromSeq: 1,
            toSeq: 2,
        })
        expect(mockPullBackupDeltas).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('pulls a change announced mid-sync once that sync finishes', async () => {
        const held = holdNextSync()
        const mgr = new BackupSyncManager(makeDeps())
        const started = mgr.start()

        await mgr.handleSocketEvent({
            kind: 'itemsUpdated',
            fromSeq: 1,
            toSeq: 2,
        })
        expect(mockPullBackupDeltas).not.toHaveBeenCalled()

        held.release()
        await started
        await vi.advanceTimersByTimeAsync(0)

        expect(mockPullBackupDeltas).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('runs the sync a restart owes once a run the stop cut off lets go', async () => {
        const held = holdNextSync()
        const mgr = new BackupSyncManager(makeDeps())
        const background = mgr.syncNow()

        mgr.stop()
        await mgr.start()
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)

        held.release()
        await background
        await vi.advanceTimersByTimeAsync(0)

        expect(mockSyncBackup).toHaveBeenCalledTimes(2)
        mgr.stop()
    })

    it('handleSocketEvent backupDeleted, once a signed request confirms it, stops syncing, deletes on-device keys, resets stores, and notifies', async () => {
        const onBackupDeleted = vi.fn()
        mockPullBackupDeltas.mockRejectedValueOnce(
            new PeraNetworkError('client', {
                status: 410,
                backendCode: 'BACKUP_DELETED',
            }),
        )
        const mgr = new BackupSyncManager({ ...makeDeps(), onBackupDeleted })
        await mgr.start()
        await mgr.handleSocketEvent({ kind: 'backupDeleted' })
        expect(mockDisconnect).toHaveBeenCalled()
        expect(mockDeleteBackupKeys).toHaveBeenCalledTimes(1)
        expect(mockResetCloudBackup).toHaveBeenCalledTimes(1)
        expect(mockResetSyncState).toHaveBeenCalledTimes(1)
        expect(mockResetSyncActivity).toHaveBeenCalledTimes(1)
        expect(onBackupDeleted).toHaveBeenCalledTimes(1)
    })

    describe('a backup deleted on another device', () => {
        const deletedError = () =>
            new PeraNetworkError('client', {
                status: 410,
                backendCode: 'BACKUP_DELETED',
            })

        const expectCleared = (onBackupDeleted: () => void) => {
            expect(mockDeleteBackupKeys).toHaveBeenCalledTimes(1)
            expect(mockResetCloudBackup).toHaveBeenCalledTimes(1)
            expect(mockResetSyncState).toHaveBeenCalledTimes(1)
            expect(mockResetSyncActivity).toHaveBeenCalledTimes(1)
            expect(onBackupDeleted).toHaveBeenCalledTimes(1)
        }

        const expectKept = (onBackupDeleted: () => void) => {
            expect(mockDeleteBackupKeys).not.toHaveBeenCalled()
            expect(mockResetCloudBackup).not.toHaveBeenCalled()
            expect(mockResetSyncState).not.toHaveBeenCalled()
            expect(mockResetSyncActivity).not.toHaveBeenCalled()
            expect(onBackupDeleted).not.toHaveBeenCalled()
        }

        // reset() nulls the id the way the real stores do.
        const resettablePort = (initialId: string | null = 'backup-123') => {
            let backupId = initialId
            const port: BackupSyncStatePort = {
                getBackupId: () => backupId,
                getDeviceId: () => 'dev-id',
                getSyncState: () => null,
                setSyncState: mockSetSyncState,
                setIsSyncing: vi.fn(),
                setBusyItems: vi.fn(),
                reset: vi.fn(() => {
                    backupId = null
                }),
            }
            return {
                port,
                replaceBackup: (id: string) => {
                    backupId = id
                },
            }
        }

        it('clears the local backup, notifies once and records no failure when a sync gets the deleted status', async () => {
            const onBackupDeleted = vi.fn()
            mockSyncBackup.mockRejectedValueOnce(deletedError())
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
            })

            await mgr.syncNow()

            expectCleared(onBackupDeleted)
            expect(mockSetSyncState).not.toHaveBeenCalled()
        })

        it('clears the same way when only the push reports it', async () => {
            const onBackupDeleted = vi.fn()
            mockSyncBackup.mockRejectedValueOnce(
                new BackupPushIncompleteError(
                    { backupId: 'backup-123', lastSyncResult: 'NONE' } as never,
                    deletedError(),
                ),
            )
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
            })

            await mgr.syncNow()

            expectCleared(onBackupDeleted)
            expect(mockSetSyncState).not.toHaveBeenCalled()
        })

        it('clears when a pull gets the deleted status', async () => {
            const onBackupDeleted = vi.fn()
            mockPullBackupDeltas.mockRejectedValueOnce(deletedError())
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
            })

            await mgr.handleSocketEvent({
                kind: 'itemsUpdated',
                fromSeq: 1,
                toSeq: 2,
            })

            expectCleared(onBackupDeleted)
        })

        it.each([
            [
                'a plain 401',
                () =>
                    new PeraNetworkError('client', {
                        status: 401,
                        backendCode: 'AUTH_FAILED',
                    }),
            ],
            [
                'an uncoded 410',
                () => new PeraNetworkError('client', { status: 410 }),
            ],
        ])(
            'records %s as a failed sync and keeps the backup',
            async (_label, makeError) => {
                const onBackupDeleted = vi.fn()
                mockSyncBackup.mockRejectedValueOnce(makeError())
                const mgr = new BackupSyncManager({
                    ...makeDeps(),
                    onBackupDeleted,
                })

                await mgr.syncNow()

                expectKept(onBackupDeleted)
                expect(mockSetSyncState).toHaveBeenCalledWith(
                    expect.objectContaining({ lastSyncResult: 'FAILED' }),
                )
            },
        )

        it.each([
            ['the backup answers', async () => ({ items: {} })],
            [
                'the request is refused',
                async () => {
                    throw new PeraNetworkError('client', {
                        status: 401,
                        backendCode: 'AUTH_FAILED',
                    })
                },
            ],
            [
                'the backup is not found',
                async () => {
                    throw new PeraNetworkError('client', { status: 404 })
                },
            ],
            [
                'the device is offline',
                async () => {
                    throw new PeraNetworkError('offline')
                },
            ],
        ])(
            'keeps everything when a socket event reports it but %s',
            async (_label, answer) => {
                const onBackupDeleted = vi.fn()
                mockPullBackupDeltas.mockImplementationOnce(answer)
                const mgr = new BackupSyncManager({
                    ...makeDeps(),
                    onBackupDeleted,
                })

                await mgr.handleSocketEvent({ kind: 'backupDeleted' })

                expect(mockPullBackupDeltas).toHaveBeenCalledTimes(1)
                expectKept(onBackupDeleted)
            },
        )

        it('leaves no socket or periodic sync behind when the first sync of start() finds it', async () => {
            mockSyncBackup.mockRejectedValueOnce(deletedError())
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.start()
            await vi.advanceTimersByTimeAsync(PERIODIC_SYNC_MS)

            expect(mockConnect).not.toHaveBeenCalled()
            expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        })

        it('clears and notifies once when a socket event and a failing sync report the same deletion', async () => {
            const onBackupDeleted = vi.fn()
            const { port } = resettablePort()
            let rejectSync: (error: unknown) => void = () => {}
            mockSyncBackup.mockImplementationOnce(
                () =>
                    new Promise((_resolve, reject) => {
                        rejectSync = reject
                    }),
            )
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
                state: port,
            })

            const syncing = mgr.syncNow()
            await mgr.handleSocketEvent({ kind: 'backupDeleted' })
            rejectSync(deletedError())
            await syncing

            expect(port.reset).toHaveBeenCalledTimes(1)
            expect(mockDeleteBackupKeys).toHaveBeenCalledTimes(1)
            expect(onBackupDeleted).toHaveBeenCalledTimes(1)
        })

        it.each([
            ['succeeds', async (stamped: SyncState) => stamped],
            [
                'is stopped',
                async () => {
                    throw new BackupSyncAbortedError()
                },
            ],
            [
                'loses its connection',
                async () => {
                    throw new Error('offline')
                },
            ],
            [
                'has pushed only a part',
                async (stamped: SyncState) => {
                    throw new BackupPushIncompleteError(
                        stamped,
                        new Error('offline'),
                    )
                },
            ],
        ])(
            'stores nothing of a run that %s after its backup was replaced',
            async (_outcome, end) => {
                const { port, replaceBackup } = resettablePort()
                const stamped = { backupId: 'backup-123', items: {} }
                mockSyncBackup.mockImplementationOnce(async deps => {
                    deps.onEditsStamped(stamped)
                    replaceBackup('newer-backup')
                    return end(stamped as unknown as SyncState)
                })

                await new BackupSyncManager({
                    ...makeDeps(),
                    state: port,
                }).syncNow()

                expect(port.setSyncState).not.toHaveBeenCalled()
            },
        )

        it('stores nothing of a pull that ends after its backup was replaced', async () => {
            const { port, replaceBackup } = resettablePort()
            mockPullBackupDeltas.mockImplementationOnce(async () => {
                replaceBackup('newer-backup')
                return { backupId: 'backup-123', items: {} }
            })

            await new BackupSyncManager({
                ...makeDeps(),
                state: port,
            }).handleSocketEvent({ kind: 'itemsUpdated' } as never)

            expect(mockPullBackupDeltas).toHaveBeenCalled()
            expect(port.setSyncState).not.toHaveBeenCalled()
        })

        it('leaves a newer backup alone when the socket of the old one reports it', async () => {
            const onBackupDeleted = vi.fn()
            const { port, replaceBackup } = resettablePort()
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
                state: port,
            })
            await mgr.start()

            replaceBackup('newer-backup')
            socketParams.current?.onEvent({ kind: 'backupDeleted' })
            await vi.advanceTimersByTimeAsync(0)

            expect(mockPullBackupDeltas).not.toHaveBeenCalled()
            expect(port.reset).not.toHaveBeenCalled()
            expect(onBackupDeleted).not.toHaveBeenCalled()
            mgr.stop()
        })

        it('leaves a newer backup alone when the answer was about the old one', async () => {
            const onBackupDeleted = vi.fn()
            const { port, replaceBackup } = resettablePort()
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                onBackupDeleted,
                state: port,
            })
            mockSyncBackup.mockImplementationOnce(async () => {
                replaceBackup('newer-backup')
                throw deletedError()
            })
            await mgr.syncNow()

            expectKept(onBackupDeleted)
            expect(port.reset).not.toHaveBeenCalled()
        })
    })

    describe('when the backup is turned off or replaced', () => {
        const portOf = (backupId: string | null, stored: unknown = null) => ({
            getBackupId: vi.fn(() => backupId),
            getDeviceId: () => 'dev-id',
            getSyncState: () => stored as SyncState | null,
            setSyncState: vi.fn(),
            setIsSyncing: vi.fn(),
            setBusyItems: vi.fn(),
            reset: vi.fn(),
        })
        const pullNow = (mgr: BackupSyncManager) =>
            mgr.handleSocketEvent({
                kind: 'itemsUpdated',
                fromSeq: 1,
                toSeq: 2,
            })

        it.each([
            ['turned off', null],
            ['replaced', 'newer-backup'],
        ])(
            'writes nothing back when it was %s during the run',
            async (_label, current) => {
                const port = portOf('backup-123')
                const leave = async () => {
                    port.getBackupId.mockReturnValue(current)
                    return { backupId: 'backup-123', lastSyncResult: 'SUCCESS' }
                }
                const mgr = new BackupSyncManager({
                    ...makeDeps(),
                    state: port,
                })

                mockSyncBackup.mockImplementationOnce(leave)
                await mgr.syncNow()
                port.getBackupId.mockReturnValue('backup-123')
                mockSyncBackup.mockImplementationOnce(async () => {
                    await leave()
                    throw new Error('offline')
                })
                await mgr.syncNow()
                port.getBackupId.mockReturnValue('backup-123')
                mockPullBackupDeltas.mockImplementationOnce(leave)
                await pullNow(mgr)

                expect(mockSyncBackup).toHaveBeenCalledTimes(2)
                expect(mockPullBackupDeltas).toHaveBeenCalledTimes(1)
                expect(port.setSyncState).not.toHaveBeenCalled()
            },
        )

        describe('and a stop cut an import short', () => {
            const stored = {
                ...createEmptySyncState('backup-123'),
                lastSyncedSeq: 7,
                items: { 'account-records/kept': { knownVer: 1 } },
            }
            const importThenStop =
                (meanwhile: () => void = () => {}) =>
                async (deps: {
                    onImported: (items: SyncState['items']) => void
                }) => {
                    deps.onImported({
                        'account-records/new': {
                            knownVer: 3,
                        } as SyncItemState,
                    })
                    meanwhile()
                    throw new BackupSyncAbortedError()
                }
            const run = async (
                kind: string,
                port: ReturnType<typeof portOf>,
                meanwhile?: () => void,
            ) => {
                const mgr = new BackupSyncManager({
                    ...makeDeps(),
                    state: port,
                })
                const engine =
                    kind === 'sync' ? mockSyncBackup : mockPullBackupDeltas
                engine.mockImplementationOnce(importThenStop(meanwhile))
                await (kind === 'sync' ? mgr.syncNow() : pullNow(mgr))
                expect(engine).toHaveBeenCalledOnce()
            }

            it.each(['sync', 'pull'])(
                'keeps what the %s imported and leaves the cursor',
                async kind => {
                    const port = portOf('backup-123', stored)

                    await run(kind, port)

                    expect(port.setSyncState).toHaveBeenCalledExactlyOnceWith({
                        ...stored,
                        items: {
                            ...stored.items,
                            'account-records/new': { knownVer: 3 },
                        },
                    })
                },
            )

            it.each([
                ['sync', 'turned off', null],
                ['sync', 'replaced', 'newer-backup'],
                ['pull', 'turned off', null],
                ['pull', 'replaced', 'newer-backup'],
            ])(
                'drops what the %s imported once the backup is %s',
                async (kind, _label, current) => {
                    const port = portOf('backup-123', stored)

                    await run(kind, port, () =>
                        port.getBackupId.mockReturnValue(current),
                    )

                    expect(port.setSyncState).not.toHaveBeenCalled()
                },
            )

            it.each(['sync', 'pull'])(
                'drops what the %s imported when another page wiped the wallet, though this one still holds the backup id',
                async kind => {
                    const port = portOf('backup-123', stored)

                    await run(kind, port, () => void endDatabaseSessions())

                    expect(port.setSyncState).not.toHaveBeenCalled()
                },
            )

            it.each(['sync', 'pull'])(
                'drops the result of a %s that ended after another page wiped the wallet',
                async kind => {
                    const port = portOf('backup-123', stored)
                    const mgr = new BackupSyncManager({
                        ...makeDeps(),
                        state: port,
                    })
                    const engine =
                        kind === 'sync' ? mockSyncBackup : mockPullBackupDeltas
                    engine.mockImplementationOnce(async () => {
                        void endDatabaseSessions()
                        return stored
                    })

                    await (kind === 'sync' ? mgr.syncNow() : pullNow(mgr))

                    expect(port.setSyncState).not.toHaveBeenCalled()
                },
            )
        })

        const leftOver = {
            backupId: 'old-backup',
            lastSyncedSeq: 90,
            lastSyncResult: 'SUCCESS',
            items: {
                'account-records/old': { knownVer: 4 },
                'account-records/held': { knownVer: 2, pendingImport: true },
            },
        }
        const repaired = {
            backupId: 'backup-123',
            items: {
                'account-records/held': { knownVer: 2, pendingImport: true },
            },
        }

        it.each(['sync', 'pull'])(
            'starts a %s over from what the current backup holds when the state is of another one',
            async run => {
                mockFetchManifestOrNull.mockResolvedValue({
                    items: { 'account-records/held': {} },
                })
                const mgr = new BackupSyncManager({
                    ...makeDeps(),
                    state: portOf('backup-123', leftOver),
                })

                await (run === 'sync' ? mgr.syncNow() : pullNow(mgr))

                const engine =
                    run === 'sync' ? mockSyncBackup : mockPullBackupDeltas
                const [, state] = engine.mock.calls[0]!
                expect(state).toMatchObject(repaired)
                expect(Object.keys(state.items)).toEqual([
                    'account-records/held',
                ])
                expect(state.lastSyncedSeq).not.toBe(90)
            },
        )

        it('starts from nothing when the current backup is still empty', async () => {
            mockFetchManifestOrNull.mockResolvedValue(null)
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                state: portOf('backup-123', leftOver),
            })

            await mgr.syncNow()

            const [, state] = mockSyncBackup.mock.calls[0]!
            expect(state).toMatchObject({ backupId: 'backup-123', items: {} })
        })

        it('stages a row action on the current backup, not on the state left over', async () => {
            mockFetchManifestOrNull.mockResolvedValue(null)
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                state: portOf('backup-123', leftOver),
            })

            await mgr.backUpAccount('A')

            expect(mockMarkAccountForBackup.mock.calls[0]![0]).toMatchObject({
                backupId: 'backup-123',
                items: {},
            })
        })
    })

    it('keepAccountInBackup persists the reviewed state', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        expect(await mgr.keepAccountInBackup('ADDR')).toBe(true)
        expect(mockSetSyncState).toHaveBeenCalled()
        mgr.stop()
    })

    describe('backUpAccount', () => {
        const ADDR = 'BACKED-UP-ADDR'

        const backedUpKey = accountRecordItemKey(hashAddress(ADDR))
        const secretKey = secretsItemKey(hashAddress(ADDR))

        const syncLeaves = (
            item: Record<string, unknown>,
            secretVersion = 1,
        ) => {
            mockSetSyncState.mockImplementation((state: unknown) => {
                storedSyncState.current = state
            })
            mockSyncBackup.mockResolvedValue({
                backupId: 'backup-123',
                lastSyncResult: 'SUCCESS',
                items: {
                    [backedUpKey]: {
                        address: ADDR,
                        record: {
                            formatVersion: 2,
                            chains: [
                                {
                                    chain: 'algorand',
                                    type: 'algo25',
                                    address: ADDR,
                                },
                            ],
                        },
                        ...item,
                    },
                    [secretKey]: {
                        address: ADDR,
                        knownVer: secretVersion,
                        status: BackupItemStatus.ACTIVE,
                    },
                },
            })
        }

        it('reports success once the server has versioned the account', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.backUpAccount(ADDR)).toBe('settled')
            mgr.stop()
        })

        it('publishes the account as busy while it waits, and clears it once settled', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const background = mgr.syncNow()

            const backedUp = mgr.backUpAccount(ADDR)
            expect(mockSetBusyItems).toHaveBeenLastCalledWith([
                `account:${ADDR}`,
            ])
            held.release()
            await background
            await backedUp

            expect(mockSetBusyItems).toHaveBeenLastCalledWith([])
            mgr.stop()
        })

        it('runs a repeat request for an account already queued only once', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const background = mgr.syncNow()

            const first = mgr.backUpAccount(ADDR)
            const repeat = mgr.backUpAccount(ADDR)
            held.release()
            await background

            expect(await first).toBe('settled')
            expect(await repeat).toBe('settled')
            // One background sync, then the single staged sync.
            expect(mockSyncBackup).toHaveBeenCalledTimes(2)
            mgr.stop()
        })

        it('reports failure when the account is still unversioned after the sync', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 0 })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.backUpAccount(ADDR)).toBe('failed')
            mgr.stop()
        })

        it('reports failure when the account record uploaded but the secret did not', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 }, 0)
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.backUpAccount(ADDR)).toBe('failed')
            mgr.stop()
        })

        it('waits out a running sync instead of refusing, then backs the account up', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())
            const running = mgr.syncNow()

            const backingUp = mgr.backUpAccount(ADDR)
            await vi.advanceTimersByTimeAsync(0)
            expect(mockSyncBackup).toHaveBeenCalledTimes(1)

            held.release()
            await running

            expect(await backingUp).toBe('settled')
            expect(mockSyncBackup).toHaveBeenCalledTimes(2)
            mgr.stop()
        })

        it('runs two rows queued behind one sync one after the other', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const held = holdNextSync()
            let active = 0
            let maxActive = 0
            mockWithBackupEncryptionKey.mockImplementation(
                async (fn: (key: Uint8Array) => unknown) => {
                    active += 1
                    maxActive = Math.max(maxActive, active)
                    try {
                        return await fn(new Uint8Array(32))
                    } finally {
                        active -= 1
                    }
                },
            )
            const mgr = new BackupSyncManager(makeDeps())
            const running = mgr.syncNow()

            // Different items: a repeat of one action on one item shares its
            // run, so it would not exercise two waiters.
            const backedUp = mgr.backUpAccount(ADDR)
            const added = mgr.addAccountFromBackup('OTHER-ADDR')
            await vi.advanceTimersByTimeAsync(0)
            held.release()
            await running

            expect(await backedUp).toBe('settled')
            expect(await added).not.toBeNull()
            expect(maxActive).toBe(1)
            mgr.stop()
        })

        it('reads no key for a row still queued when the app locks', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 1 })
            const held = holdNextSync()
            const deps = makeDeps()
            const mgr = new BackupSyncManager(deps)
            const running = mgr.syncNow()

            const backingUp = mgr.backUpAccount(ADDR)
            await vi.advanceTimersByTimeAsync(0)
            deps.isLocked.mockReturnValue(true)
            held.release()
            await running

            expect(await backingUp).toBe('refused')
            expect(mockWithBackupEncryptionKey).toHaveBeenCalledTimes(1)
            expect(mockSyncBackup).toHaveBeenCalledTimes(1)
            mgr.stop()
        })

        it('reports a back-up whose upload a stop cut off as deferred, not failed', async () => {
            syncLeaves({ status: BackupItemStatus.ACTIVE, knownVer: 0 })
            const held = holdNextSync()
            const mgr = new BackupSyncManager(makeDeps())

            const backedUp = mgr.backUpAccount(ADDR)
            await vi.waitFor(() => expect(held.deps).not.toBeNull())
            mgr.stop()
            held.release()

            expect(await backedUp).toBe('deferred')
        })

        it('reports failure when the sync itself threw', async () => {
            mockSetSyncState.mockImplementation((state: unknown) => {
                storedSyncState.current = state
            })
            mockSyncBackup.mockRejectedValue(new Error('network down'))
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.backUpAccount(ADDR)).toBe('failed')
            mgr.stop()
        })
    })

    describe('backUpPasskey', () => {
        const CREDENTIAL_ID = 'cred-1'

        // The port holds its own copy of the state, apart from the mocked
        // store module, so a read that bypassed it would find nothing.
        const statePortAfterSync = (
            item: Record<string, unknown>,
        ): BackupSyncStatePort => {
            let stored: SyncState | null = null
            mockSyncBackup.mockResolvedValue({
                backupId: 'backup-123',
                lastSyncResult: 'SUCCESS',
                items: {
                    [passkeyItemKey(hashAddress(CREDENTIAL_ID))]: {
                        address: CREDENTIAL_ID,
                        ...item,
                    },
                },
            })
            return {
                getBackupId: () => 'backup-123',
                getDeviceId: () => 'dev-id',
                getSyncState: () => stored,
                setSyncState: next => {
                    stored = next
                },
                setIsSyncing: vi.fn(),
                setBusyItems: vi.fn(),
                reset: vi.fn(),
            }
        }

        it('reports success once the server has versioned the passkey', async () => {
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                state: statePortAfterSync({
                    status: BackupItemStatus.ACTIVE,
                    knownVer: 1,
                }),
            })

            expect(await mgr.backUpPasskey(CREDENTIAL_ID)).toBe('settled')
            mgr.stop()
        })

        it('reports failure when the passkey is still unversioned after the sync', async () => {
            const mgr = new BackupSyncManager({
                ...makeDeps(),
                state: statePortAfterSync({
                    status: BackupItemStatus.ACTIVE,
                    knownVer: 0,
                }),
            })

            expect(await mgr.backUpPasskey(CREDENTIAL_ID)).toBe('failed')
            mgr.stop()
        })
    })

    describe('deleteAccountFromBackup', () => {
        const ADDR = 'DELETED-ADDR'

        const deleteLeaves = (items: Record<string, unknown>) => {
            mockSetSyncState.mockImplementation((state: unknown) => {
                storedSyncState.current = state
            })
            mockDeleteFromBackup.mockImplementation(() => ({
                state: {
                    backupId: 'backup-123',
                    lastSyncResult: 'SUCCESS',
                    items,
                },
                keys: Object.keys(items),
            }))
        }

        it('settles once the keys are no longer marked for deletion', async () => {
            deleteLeaves({
                [accountItemKey(hashAddress(ADDR))]: {
                    status: BackupItemStatus.IGNORED,
                },
            })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.deleteAccountFromBackup(ADDR)).toBe('settled')
            mgr.stop()
        })

        it('queues when the request failed and left a retry behind', async () => {
            deleteLeaves({
                [accountItemKey(hashAddress(ADDR))]: {
                    status: BackupItemStatus.ACTIVE,
                    pendingDelete: true,
                },
            })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.deleteAccountFromBackup(ADDR)).toBe('queued')
            mgr.stop()
        })

        it.each([
            ['an account that is not on this device', true, [], []],
            ['nothing when the accounts failed to load', false, [], undefined],
            ['nothing for an account still here', true, [ADDR], undefined],
        ])('notes as gone %s', async (_label, isTrusted, held, heldChains) => {
            const key = accountRecordItemKey(hashAddress(ADDR))
            deleteLeaves({
                [key]: {
                    status: BackupItemStatus.IGNORED,
                    addresses: [ADDR],
                },
            })
            accountsState.isTrusted = isTrusted
            accountsState.current = held.map(address => watch(address))
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.deleteAccountFromBackup(ADDR, {
                accountId: held[0],
            })

            expect(
                (storedSyncState.current as SyncState).items[key].heldChains,
            ).toEqual(heldChains)
            accountsState.isTrusted = true
            mgr.stop()
        })

        it('refuses without staging anything while a sync holds the lock', async () => {
            deleteLeaves({
                [accountItemKey(hashAddress(ADDR))]: {
                    status: BackupItemStatus.IGNORED,
                },
            })
            mockWithBackupEncryptionKey.mockResolvedValueOnce(null)
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.deleteAccountFromBackup(ADDR)).toBe('refused')
            mgr.stop()
        })

        // An HD account's seed lives under its first derived sibling, so the
        // stranded key hashes that sibling's address, not the account's.
        it('queues when the stranded key is the seed under a sibling address', async () => {
            deleteLeaves({
                [accountItemKey(hashAddress(ADDR))]: {
                    status: BackupItemStatus.IGNORED,
                },
                [secretsItemKey(hashAddress('SEED-FIRST'))]: {
                    status: BackupItemStatus.ACTIVE,
                    pendingDelete: true,
                },
            })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.deleteAccountFromBackup(ADDR)).toBe('queued')
            mgr.stop()
        })
    })

    it('deletes for the account it is given, not another at the same address', async () => {
        const holder = (id: string, kind: string) => ({
            id,
            custody: { kind },
            chains: { algorand: { address: 'SHARED' } },
        })
        accountsState.current = [
            holder('signs', 'local'),
            holder('sees', 'watch'),
        ]
        const mgr = new BackupSyncManager(makeDeps())
        const lastKinds = () => mockDeleteFromBackup.mock.lastCall?.[0].ownKinds

        await mgr.deleteAccountFromBackup('SHARED', { accountId: 'sees' })
        expect(lastKinds()).toEqual(new Set(['watch']))

        await mgr.deleteAccountFromBackup('SHARED', { accountId: 'signs' })
        expect(lastKinds()).toBeNull()
        mgr.stop()
    })

    describe('an account that changed while its delete waited behind a sync', () => {
        const holder = (id: string, kind: string) => ({
            id,
            custody: { kind },
            chains: { algorand: { address: 'SHARED' } },
        })
        let releaseSync: () => void = () => {}

        const deleteBehindSync = (
            mgr: BackupSyncManager,
            options: Parameters<
                BackupSyncManager['deleteAccountFromBackup']
            >[1] = { accountId: 'sees' },
        ) => {
            mockSyncBackup.mockImplementationOnce(
                () =>
                    new Promise(resolve => {
                        releaseSync = () => resolve(storedSyncState.current)
                    }),
            )
            void mgr.syncNow()
            return mgr.deleteAccountFromBackup('SHARED', options)
        }

        beforeEach(() => {
            mockDeleteFromBackup.mockClear()
        })

        it('refuses rather than delete for another account at the address once the named one is gone', async () => {
            accountsState.current = [
                holder('signs', 'local'),
                holder('sees', 'watch'),
            ]
            const mgr = new BackupSyncManager(makeDeps())

            const outcome = deleteBehindSync(mgr)
            accountsState.current = [holder('signs', 'local')]
            releaseSync()

            expect(await outcome).toBe('refused')
            expect(mockDeleteFromBackup).not.toHaveBeenCalled()
            mgr.stop()
        })

        it('refuses a delete asked of a watch account that holds its key by the time it runs', async () => {
            accountsState.current = [holder('sees', 'watch')]
            const mgr = new BackupSyncManager(makeDeps())

            const outcome = deleteBehindSync(mgr)
            accountsState.current = [holder('sees', 'local')]
            releaseSync()

            expect(await outcome).toBe('refused')
            expect(mockDeleteFromBackup).not.toHaveBeenCalled()
            mgr.stop()
        })

        it('refuses a review delete once an account holds the address', async () => {
            accountsState.current = []
            const mgr = new BackupSyncManager(makeDeps())

            const outcome = deleteBehindSync(mgr, { reviewedKind: 'watch' })
            accountsState.current = [holder('signs', 'local')]
            releaseSync()

            expect(await outcome).toBe('refused')
            expect(mockDeleteFromBackup).not.toHaveBeenCalled()
            mgr.stop()
        })

        it('refuses a review delete of an address an account already held when it was asked', async () => {
            accountsState.current = [holder('signs', 'local')]
            const mgr = new BackupSyncManager(makeDeps())

            expect(
                await mgr.deleteAccountFromBackup('SHARED', {
                    reviewedKind: 'watch',
                }),
            ).toBe('refused')
            expect(mockDeleteFromBackup).not.toHaveBeenCalled()
            mgr.stop()
        })

        it('refuses a review delete the backup no longer leaves to its row', async () => {
            accountsState.current = []
            mockDeleteFromBackup.mockResolvedValueOnce(null)
            const mgr = new BackupSyncManager(makeDeps())

            expect(
                await mgr.deleteAccountFromBackup('SHARED', {
                    reviewedKind: 'watch',
                }),
            ).toBe('refused')
            mgr.stop()
        })
    })

    describe('an account held on two chains', () => {
        const heldOnTwoChains = {
            id: 'two-chains',
            address: 'ALGO',
            custody: { kind: 'local', seed: null },
            chains: {
                algorand: { address: 'ALGO' },
                ethereum: { address: '0xeth' },
            },
        }
        const calledWithAddresses = (mock: typeof mockMarkAccountForBackup) =>
            mock.mock.calls.map(([, address]) => address)

        beforeEach(() => {
            accountsState.current = [heldOnTwoChains]
            mockSetSyncState.mockImplementation((state: unknown) => {
                storedSyncState.current = state
            })
        })

        afterEach(() => {
            mockDeleteFromBackup.mockImplementation(
                ({ state }: { state: unknown }) => ({ state, keys: [] }),
            )
        })

        it('keeps every chain address when one of them is kept', async () => {
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.keepAccountInBackup('0xeth')

            expect(
                mockKeepAccountInBackup.mock.calls.map(
                    ([, address]) => address,
                ),
            ).toEqual(['ALGO', '0xeth'])
            mgr.stop()
        })

        it('backs every chain address up when one of them is', async () => {
            mockSyncBackup.mockResolvedValue({
                backupId: 'backup-123',
                lastSyncResult: 'SUCCESS',
                items: {
                    [accountItemKey(hashAddress('0xeth'))]: {
                        address: '0xeth',
                        status: BackupItemStatus.ACTIVE,
                        knownVer: 1,
                    },
                },
            })
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.backUpAccount('0xeth')

            expect(calledWithAddresses(mockMarkAccountForBackup)).toEqual([
                'ALGO',
                '0xeth',
            ])
            mgr.stop()
        })

        it('deletes every chain address one after the other, collecting their keys', async () => {
            mockDeleteFromBackup.mockImplementation(
                ({ address, state }: { address: string; state: object }) => ({
                    state: { ...state, items: {} },
                    keys: [accountItemKey(hashAddress(address))],
                }),
            )
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.deleteAccountFromBackup('ALGO', {
                accountId: 'two-chains',
            })

            expect(
                mockDeleteFromBackup.mock.calls.map(([{ address }]) => address),
            ).toEqual(['ALGO', '0xeth'])
            mgr.stop()
        })

        it('settles a back-up only once every chain address is backed up', async () => {
            mockSyncBackup.mockResolvedValue({
                backupId: 'backup-123',
                lastSyncResult: 'SUCCESS',
                items: {
                    [accountItemKey(hashAddress('0xeth'))]: {
                        address: '0xeth',
                        status: BackupItemStatus.ACTIVE,
                        knownVer: 1,
                    },
                },
            })
            const mgr = new BackupSyncManager(makeDeps())

            expect(await mgr.backUpAccount('0xeth')).not.toBe('settled')
            mgr.stop()
        })

        it('acts on the address alone when no local account holds it', async () => {
            const mgr = new BackupSyncManager(makeDeps())

            await mgr.keepAccountInBackup('0xunheld')

            expect(
                mockKeepAccountInBackup.mock.calls.map(
                    ([, address]) => address,
                ),
            ).toEqual(['0xunheld'])
            mgr.stop()
        })
    })

    it('reads and writes backup state through an injected state port', async () => {
        const state = {
            getBackupId: () => 'injected-backup',
            getDeviceId: () => 'injected-device',
            getSyncState: () => null,
            setSyncState: vi.fn(),
            setIsSyncing: vi.fn(),
            setBusyItems: vi.fn(),
            reset: vi.fn(),
        }
        const mgr = new BackupSyncManager({ ...makeDeps(), state })

        await mgr.syncNow()

        expect(mockSyncBackup).toHaveBeenCalledWith(
            expect.objectContaining({
                backupId: 'injected-backup',
                deviceId: 'injected-device',
            }),
            expect.objectContaining({ backupId: 'injected-backup' }),
        )
        expect(state.setIsSyncing).toHaveBeenCalledWith(true)
        expect(state.setSyncState).toHaveBeenCalledOnce()
        expect(mockSetSyncState).not.toHaveBeenCalled()
    })

    it('keeps a hold and a pending delete another page saved while a sync was running', async () => {
        const itemOf = (choice: Partial<SyncItemState> = {}) =>
            ({
                status: BackupItemStatus.ACTIVE,
                knownVer: 1,
                ...choice,
            }) as SyncItemState
        const stateWith = (x: SyncItemState, y: SyncItemState) =>
            ({
                backupId: 'backup-123',
                lastSyncedSeq: 0,
                items: { X: x, Y: y },
            }) as unknown as SyncState
        let stored = stateWith(itemOf(), itemOf())
        const state: BackupSyncStatePort = {
            getBackupId: () => 'backup-123',
            getDeviceId: () => 'dev-id',
            getSyncState: () => stored,
            setSyncState: next => {
                stored = next
            },
            setIsSyncing: vi.fn(),
            setBusyItems: vi.fn(),
            reset: vi.fn(),
        }
        const mgr = new BackupSyncManager({ ...makeDeps(), state })
        let finish: (next: SyncState) => void = () => {}
        mockSyncBackup.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    finish = resolve
                }),
        )

        const run = mgr.syncNow()
        await vi.waitFor(() => expect(mockSyncBackup).toHaveBeenCalled())
        stored = stateWith(
            itemOf({ pendingImport: true }),
            itemOf({ pendingDelete: true }),
        )
        finish(stateWith(itemOf(), itemOf()))
        await run

        expect(stored.items.X.pendingImport).toBe(true)
        expect(stored.items.Y.pendingDelete).toBe(true)
    })

    it('records FAILED for a new backup whose keys could not be read, after another was turned off', async () => {
        let stored: Nullable<SyncState> = createEmptySyncState('backup-123')
        const mgr = new BackupSyncManager({
            ...makeDeps(),
            state: {
                getBackupId: () => 'backup-123',
                getDeviceId: () => 'dev-id',
                getSyncState: () => stored,
                setSyncState: next => {
                    stored = next
                },
                setIsSyncing: vi.fn(),
                setBusyItems: vi.fn(),
                reset: vi.fn(),
            },
        })
        await mgr.syncNow()
        stored = null
        mockWithBackupEncryptionKey.mockRejectedValueOnce(
            new Error('keystore unavailable'),
        )

        await mgr.syncNow()

        expect(stored).toMatchObject({ lastSyncResult: 'FAILED' })
    })

    it('getBackupSyncManager returns the instance from initializeBackupSyncManager', () => {
        const mgr = initializeBackupSyncManager(makeDeps())
        expect(getBackupSyncManager()).toBe(mgr)
        mgr.stop()
    })
})

describe('BackupSyncManager account watcher', () => {
    const ACCOUNT_DEBOUNCE_MS = 2000

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        mockSyncBackup.mockResolvedValue({
            backupId: 'backup-123',
            lastSyncResult: 'SUCCESS',
        })
        mockHasBackupCredentials.mockReturnValue(true)
        storedSyncState.current = null
        storedDeviceId.current = null
        accountsState.current = []
        accountsListeners.current = []
        contactsState.current = []
        contactsListeners.current = []
        settingsState.current = TEST_SETTINGS
        settingsListeners.current = []
        mockWithBackupEncryptionKey.mockImplementation(
            async (fn: (key: Uint8Array) => unknown) => fn(new Uint8Array(32)),
        )
        mockWithBackupItemKey.mockImplementation(
            async (fn: (key: Uint8Array) => unknown) =>
                fn(new Uint8Array(32).fill(1)),
        )
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('syncs once after the debounce when an account is added', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mockSyncBackup.mockClear()

        setAccounts([watch('A')])
        expect(mockSyncBackup).not.toHaveBeenCalled()

        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('coalesces a burst of additions into one sync', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mockSyncBackup.mockClear()

        setAccounts([watch('A')])
        setAccounts([watch('A'), watch('B')])
        setAccounts([watch('A'), watch('B'), watch('C')])

        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('syncs when an account is renamed', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        accountsState.current = [watch('A', 'Old')]
        await mgr.start()
        mockSyncBackup.mockClear()

        setAccounts([watch('A', 'New')])
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('syncs when a contact is added', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mockSyncBackup.mockClear()

        setContacts([{ addresses: { algorand: 'C1' }, name: 'Alice' }])
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('does not sync for a contact write the backup cannot see', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        contactsState.current = [
            { addresses: { algorand: 'C1' }, name: 'Alice' },
        ]
        await mgr.start()
        mockSyncBackup.mockClear()

        setContacts([{ addresses: { algorand: 'C1' }, name: 'Alice' }])
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).not.toHaveBeenCalled()
        mgr.stop()
    })

    it('syncs when a synced setting changes', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mockSyncBackup.mockClear()

        setSettings({ ...TEST_SETTINGS, language: 'tr' })
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('does not sync for a settings-store write that touches no synced setting', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mockSyncBackup.mockClear()

        setSettings({ ...TEST_SETTINGS })
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).not.toHaveBeenCalled()
        mgr.stop()
    })

    it('does not sync for a store write the backup cannot see', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        accountsState.current = [watch('A', 'Same')]
        await mgr.start()
        mockSyncBackup.mockClear()

        setAccounts([watch('A', 'Same')])
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).not.toHaveBeenCalled()
        mgr.stop()
    })

    it('stops watching after stop()', async () => {
        const mgr = new BackupSyncManager(makeDeps())
        await mgr.start()
        mgr.stop()
        mockSyncBackup.mockClear()

        setAccounts([watch('A')])
        setSettings({ ...TEST_SETTINGS, language: 'tr' })
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).not.toHaveBeenCalled()
        expect(settingsListeners.current).toHaveLength(0)
    })

    it('still syncs a change that arrived while a sync was running', async () => {
        let release: () => void = () => {}
        mockSyncBackup.mockImplementationOnce(
            () =>
                new Promise(resolve => {
                    release = () =>
                        resolve({
                            backupId: 'backup-123',
                            lastSyncResult: 'SUCCESS',
                        })
                }),
        )
        const mgr = new BackupSyncManager(makeDeps())
        const started = mgr.start()

        setAccounts([watch('A')])
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)
        expect(mockSyncBackup).toHaveBeenCalledTimes(1)

        release()
        await started
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).toHaveBeenCalledTimes(2)
        mgr.stop()
    })
})

describe('BackupSyncManager passkey watcher', () => {
    const ACCOUNT_DEBOUNCE_MS = 2000

    beforeEach(() => {
        vi.useFakeTimers()
        vi.clearAllMocks()
        mockSyncBackup.mockResolvedValue({
            backupId: 'backup-123',
            lastSyncResult: 'SUCCESS',
        })
        mockHasBackupCredentials.mockReturnValue(true)
        storedSyncState.current = null
        storedDeviceId.current = null
        accountsState.current = []
        accountsListeners.current = []
        contactsState.current = []
        contactsListeners.current = []
        settingsState.current = TEST_SETTINGS
        settingsListeners.current = []
        mockWithBackupEncryptionKey.mockImplementation(
            async (fn: (key: Uint8Array) => unknown) => fn(new Uint8Array(32)),
        )
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('schedules a sync when the injected watcher reports a passkey change', async () => {
        let onChange: () => void = () => {}
        const subscribePasskeyChanges = vi.fn((cb: () => void) => {
            onChange = cb
            return vi.fn()
        })
        const mgr = new BackupSyncManager({
            ...makeDeps(),
            subscribePasskeyChanges,
        })
        await mgr.start()
        mockSyncBackup.mockClear()

        // The manager never calls `listPasskeys` here: the cheap filtering
        // that decided this was worth a sync already ran in the injector.
        onChange()
        await vi.advanceTimersByTimeAsync(ACCOUNT_DEBOUNCE_MS)

        expect(mockSyncBackup).toHaveBeenCalledTimes(1)
        mgr.stop()
    })

    it('unsubscribes on stop() and does not leak a second listener across a stop/start cycle', async () => {
        const unsubscribeFirst = vi.fn()
        const unsubscribeSecond = vi.fn()
        const subscribePasskeyChanges = vi
            .fn()
            .mockReturnValueOnce(unsubscribeFirst)
            .mockReturnValueOnce(unsubscribeSecond)
        const mgr = new BackupSyncManager({
            ...makeDeps(),
            subscribePasskeyChanges,
        })

        await mgr.start()
        expect(subscribePasskeyChanges).toHaveBeenCalledTimes(1)
        expect(unsubscribeFirst).not.toHaveBeenCalled()

        mgr.stop()
        expect(unsubscribeFirst).toHaveBeenCalledTimes(1)

        await mgr.start()
        expect(subscribePasskeyChanges).toHaveBeenCalledTimes(2)
        expect(unsubscribeSecond).not.toHaveBeenCalled()

        mgr.stop()
        expect(unsubscribeSecond).toHaveBeenCalledTimes(1)
        // The first cycle's teardown isn't invoked again by the second.
        expect(unsubscribeFirst).toHaveBeenCalledTimes(1)
    })
})
