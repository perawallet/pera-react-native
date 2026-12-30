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

import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import {
    useDeleteAllData,
    clearAccountsStore,
    clearPendingWipe,
    readPendingWipe,
    retryWebViewDataClear,
} from '@hooks/useDeleteAllData'
import { useWipeRecoveryStore } from '@hooks/useWipeRecoveryStore'
import { useKMS } from '@perawallet/wallet-core-kms'
import { usePinCode } from '@perawallet/wallet-core-security'
import { useQueryClient } from '@tanstack/react-query'
import { clearAllStores, logger } from '@perawallet/wallet-core-shared'
import type { ConnectionRegistry } from '@perawallet/wallet-core-connections'

vi.mock('@perawallet/wallet-core-kms', () => ({
    useKMS: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-security', () => ({
    usePinCode: vi.fn(),
}))

const kvItems = new Map<string, string>()
const mockRemoveItem = vi.fn((key: string) => kvItems.delete(key))
const mockSetItem = vi.fn((key: string, value: string) =>
    kvItems.set(key, value),
)
const mockGetItem = vi.fn((key: string) => kvItems.get(key) ?? null)
const mockTrim = vi.fn()
const mockClearKeystore = vi.fn().mockResolvedValue(undefined)
const mockClearDatabase = vi.fn().mockResolvedValue(undefined)
const mockEndDatabaseSessions = vi.fn().mockResolvedValue(undefined)
const mockSuspendBackupSync = vi.fn().mockResolvedValue(() => {})
const mockDiscardKeptDatabase = vi.fn().mockResolvedValue(undefined)
const mockResetLegacyData = vi.fn().mockResolvedValue(undefined)
const mockClearPasskeyCredentials = vi.fn().mockResolvedValue(undefined)
const mockClearConnections = vi.fn().mockResolvedValue(undefined)
const mockClearWebViewData = vi.fn().mockResolvedValue(undefined)

const mockKeyValueStorage = {
    removeItem: mockRemoveItem,
    setItem: mockSetItem,
    getItem: mockGetItem,
    trim: mockTrim,
}
vi.mock('@perawallet/wallet-extension-provider', () => ({
    clearDataStores: vi.fn(),
    getProvider: () => ({
        keyValueStorage: mockKeyValueStorage,
        database: {},
        migration: { resetLegacyData: mockResetLegacyData },
        passkeyAutofill: { clearCredentials: mockClearPasskeyCredentials },
        connections: { store: { clear: mockClearConnections } },
        webViewData: { clear: () => mockClearWebViewData() },
    }),
    clearKeystore: (...args: unknown[]) => mockClearKeystore(...args),
}))

vi.mock('@perawallet/wallet-core-database', () => ({
    PHISHING_LIST_TABLES: ['phishing_list_domains', 'phishing_list_addresses'],
    clearDatabase: (...args: unknown[]) => mockClearDatabase(...args),
    endDatabaseSessions: () => mockEndDatabaseSessions(),
    discardKeptDatabase: (...args: unknown[]) =>
        mockDiscardKeptDatabase(...args),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    logger: { api: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    clearAllStores: vi.fn(),
}))

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: vi.fn(),
}))

const mockDeleteDevices = vi.fn()
const mockCaptureDevices = vi.fn()
const mockHoldDeviceSecrets = vi.fn()
const mockReleaseDeviceSecrets = vi.fn()
const mockRemoveLeftoverSecrets = vi.fn()
const mockPauseEnded = vi.fn()
const mockRequestRegistration = vi.fn()
vi.mock('@perawallet/wallet-core-device', () => ({
    captureDevicesForDeletion: () => mockCaptureDevices(),
    holdDeviceSecrets: () => mockHoldDeviceSecrets(),
    removeLeftoverDeviceSecrets: () => mockRemoveLeftoverSecrets(),
    withRegistrationsPaused: async (task: () => Promise<unknown>) => {
        try {
            return await task()
        } finally {
            mockPauseEnded()
        }
    },
    useDeviceStore: {
        getState: () => ({ requestRegistration: mockRequestRegistration }),
    },
}))

// `useOptionalConnectionRegistry` returns `null` when `ConnectionsProvider`
// isn't mounted above the caller — the duress wipe's real situation, since
// `AutoLockGuard` sits above it. Tests that need a live registry override
// this per-test with `mockReturnValue`.
const mockDisconnectAll = vi.fn().mockResolvedValue(undefined)
const mockUseOptionalConnectionRegistry = vi.fn<
    () => Pick<ConnectionRegistry, 'disconnectAll'> | null
>(() => null)
// The module-level accessor the provider publishes to, which is how the
// duress path reaches a registry it cannot see through context.
const mockGetActiveConnectionRegistry = vi.fn<
    () => Pick<ConnectionRegistry, 'disconnectAll'> | null
>(() => null)
vi.mock('@perawallet/wallet-core-connections', () => ({
    useOptionalConnectionRegistry: () => mockUseOptionalConnectionRegistry(),
    getActiveConnectionRegistry: () => mockGetActiveConnectionRegistry(),
}))

const mockClearWalletConnectV1Storage = vi.fn()
const mockClearWalletConnectV2Storage = vi.fn()
vi.mock('@perawallet/wallet-core-walletconnect', () => ({
    LEGACY_STORE_KEY: 'wallet-connect-store',
    LEGACY_IMPORTED_IDS_KEY: 'wallet-connect-store:imported',
    clearWalletConnectV1Storage: (...args: unknown[]) =>
        mockClearWalletConnectV1Storage(...args),
    clearWalletConnectV2Storage: (...args: unknown[]) =>
        mockClearWalletConnectV2Storage(...args),
}))

const mockDestroyVault = vi.fn().mockResolvedValue(undefined)
vi.mock('../destroyVault', () => ({
    destroyVault: (...args: unknown[]) => mockDestroyVault(...args),
}))

const mockResumeWebViews = vi.fn()
const mockSuspendWebViews = vi.fn(async () => mockResumeWebViews)
vi.mock('@modules/webview', () => ({
    suspendWebViews: () => mockSuspendWebViews(),
}))

const mockClearStagedFiles = vi.fn()
vi.mock('@utils/stagedFiles', () => ({
    clearStagedFiles: () => mockClearStagedFiles(),
}))

const { mockDenyAnalyticsConsent } = vi.hoisted(() => ({
    mockDenyAnalyticsConsent: vi.fn(),
}))
vi.mock('@perawallet/wallet-core-settings', () => ({
    denyAnalyticsConsent: mockDenyAnalyticsConsent,
}))

const { mockAccountsResetState, mockAccountsClearStorage } = vi.hoisted(() => ({
    mockAccountsResetState: vi.fn(),
    mockAccountsClearStorage: vi.fn(),
}))
vi.mock('@perawallet/wallet-core-backup', () => ({
    suspendBackupSync: () => mockSuspendBackupSync(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    WIPE_IN_PROGRESS_KEY: 'wipe-in-progress',
    useAccountsStore: Object.assign(vi.fn(), {
        getState: () => ({ resetState: mockAccountsResetState }),
        persist: { clearStorage: mockAccountsClearStorage },
    }),
}))

const KEPT_STORES = { skip: ['site-safety-phishing-lists-store'] }

describe('useDeleteAllData', () => {
    const mockDeleteKey = vi.fn()
    const mockRemoveQueries = vi.fn()
    const mockCancelQueries = vi.fn().mockResolvedValue(undefined)
    const mockSavePin = vi.fn().mockResolvedValue(undefined)

    beforeEach(() => {
        kvItems.clear()
        useWipeRecoveryStore.setState(false)
        // Call history is cleared between tests but implementations are not,
        // so "no provider mounted" is restored here as this file's default.
        mockUseOptionalConnectionRegistry.mockReturnValue(null)
        mockGetActiveConnectionRegistry.mockReturnValue(null)
        mockDisconnectAll.mockResolvedValue(undefined)
        mockClearConnections.mockResolvedValue(undefined)
        ;(useKMS as Mock).mockReturnValue({
            keys: new Map([
                ['key-1', { id: 'key-1' }],
                ['key-2', { id: 'key-2' }],
            ]),
            deleteKey: mockDeleteKey,
        })
        ;(usePinCode as Mock).mockReturnValue({
            savePin: mockSavePin,
        })
        ;(useQueryClient as Mock).mockReturnValue({
            removeQueries: mockRemoveQueries,
            cancelQueries: mockCancelQueries,
        })
        mockDeleteDevices.mockResolvedValue(undefined)
        mockCaptureDevices.mockResolvedValue(mockDeleteDevices)
        mockHoldDeviceSecrets.mockResolvedValue(mockReleaseDeviceSecrets)
        mockRemoveLeftoverSecrets.mockResolvedValue(undefined)
    })

    it('should delete keys, delete devices, clear PIN, and clear ALL stores including accounts', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockRemoveQueries).toHaveBeenCalledTimes(1)
        expect(mockDeleteKey).toHaveBeenCalledTimes(2)
        expect(mockDeleteKey).toHaveBeenCalledWith('key-1')
        expect(mockDeleteKey).toHaveBeenCalledWith('key-2')
        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
        expect(mockSavePin).toHaveBeenCalledWith(null)
        // Wipe must empty the live DB in place — never close/delete/reopen the
        // connection, which would free the native handle out from under any
        // in-flight statement and crash libexpo-sqlite.so.
        expect(mockClearDatabase).toHaveBeenCalledTimes(1)
        expect(mockDiscardKeptDatabase).toHaveBeenCalledTimes(1)
        expect(mockResetLegacyData).toHaveBeenCalledTimes(1)
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
    })

    it('keeps the phishing lists, which are public and only refilled by a refresh', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
        expect(mockClearDatabase).toHaveBeenCalledWith(undefined, {
            keep: ['phishing_list_domains', 'phishing_list_addresses'],
        })
    })

    it('cancels in-flight queries before teardown and removes the cache only after stores are cleared', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockCancelQueries).toHaveBeenCalledTimes(1)
        expect(mockRemoveQueries).toHaveBeenCalledTimes(1)

        // Cancelling happens before stores are cleared (aborts in-flight
        // fetches); the cache is removed only after, so React Query can't
        // recreate and refetch an observed query against the deleted database.
        const cancelOrder = mockCancelQueries.mock.invocationCallOrder[0]
        const clearOrder = (clearAllStores as Mock).mock.invocationCallOrder[0]
        const removeOrder = mockRemoveQueries.mock.invocationCallOrder[0]
        expect(cancelOrder).toBeLessThan(clearOrder)
        expect(removeOrder).toBeGreaterThan(clearOrder)
    })

    it('reads the device secrets before the keys go and deletes the devices after it, while no window can make a secret', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        const order = [
            mockCaptureDevices,
            mockDeleteKey,
            mockClearKeystore,
            mockDeleteDevices,
            clearAllStores as Mock,
            mockDestroyVault,
            mockRemoveLeftoverSecrets,
            mockReleaseDeviceSecrets,
            mockPauseEnded,
            mockRequestRegistration,
        ].map(step => step.mock.invocationCallOrder[0])
        expect(order).toEqual([...order].sort((a, b) => a - b))
        expect(mockHoldDeviceSecrets.mock.invocationCallOrder[0]).toBeLessThan(
            mockDeleteKey.mock.invocationCallOrder[0],
        )
        expect(mockRequestRegistration).toHaveBeenCalledOnce()
    })

    it('removes leftover device secrets also when the vault stays', async () => {
        mockDestroyVault.mockRejectedValueOnce(new Error('storage gone'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toMatchObject({
                errors: [expect.objectContaining({ message: 'storage gone' })],
            })
        })

        expect(mockRemoveLeftoverSecrets).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBe('delete-all')
    })

    it('ends the wipe when a device secret could not be removed', async () => {
        mockRemoveLeftoverSecrets.mockRejectedValueOnce(new Error('stuck'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(readPendingWipe()).toBeNull()
        expect(logger.error).toHaveBeenCalledWith(
            'Failed to remove leftover device secrets',
            { error: expect.any(Error) },
        )
    })

    it('lets go of the secrets but asks for no registration when the wipe fails', async () => {
        mockSavePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toThrow()
        })

        expect(mockReleaseDeviceSecrets).toHaveBeenCalledTimes(1)
        expect(mockPauseEnded).toHaveBeenCalledTimes(1)
        expect(mockRequestRegistration).not.toHaveBeenCalled()
    })

    it('settles saves under way, clears the stores, then empties the database', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        const steps = [
            mockEndDatabaseSessions,
            clearAllStores as Mock,
            mockRemoveQueries,
            mockClearDatabase,
        ].map(step => step.mock.invocationCallOrder[0])
        expect(steps).toEqual(steps.toSorted((a, b) => a - b))
    })

    it('stops the backup sync before the keys go, and again before the stores do', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        const [first, second] =
            mockSuspendBackupSync.mock.invocationCallOrder.slice(-2)
        expect(first).toBeLessThan(mockDeleteKey.mock.invocationCallOrder[0])
        expect(second).toBeGreaterThan(
            mockClearKeystore.mock.invocationCallOrder[0],
        )
        expect(second).toBeLessThan(
            (clearAllStores as Mock).mock.invocationCallOrder[0],
        )
    })

    it('finishes over a backup sync that never stops', async () => {
        vi.useFakeTimers()
        mockSuspendBackupSync
            .mockReturnValueOnce(new Promise(() => {}))
            .mockReturnValueOnce(new Promise(() => {}))
        try {
            const { result } = renderHook(() => useDeleteAllData())
            const wiped = result.current.deleteAllData()
            await act(() => vi.advanceTimersByTimeAsync(10_000))
            await wiped

            expect(mockClearKeystore).toHaveBeenCalledTimes(1)
            expect(clearAllStores).toHaveBeenCalled()
            expect(readPendingWipe()).toBeNull()
        } finally {
            vi.useRealTimers()
        }
    })

    it('marks the wipe again when one that died left its mark, so other pages hear of it', async () => {
        kvItems.set('wipe-in-progress', 'delete-all')
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockRemoveItem.mock.calls[0]).toEqual(['wipe-in-progress'])
        expect(mockRemoveItem.mock.invocationCallOrder[0]).toBeLessThan(
            mockSetItem.mock.invocationCallOrder[0],
        )
    })

    it('clears the in-app browser data after the stores that close it, and finishes the wipe if that fails', async () => {
        mockClearWebViewData.mockRejectedValueOnce(new Error('no web view'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockClearWebViewData).toHaveBeenCalledTimes(1)
        expect(
            mockClearWebViewData.mock.invocationCallOrder[0],
        ).toBeGreaterThan((clearAllStores as Mock).mock.invocationCallOrder[0])
        expect(mockDestroyVault).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBeNull()
    })

    it('unmounts every in-app browser page before clearing its data, and lets pages mount again after', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        const order = [
            mockSuspendWebViews,
            mockClearWebViewData,
            mockResumeWebViews,
        ].map(step => step.mock.invocationCallOrder[0])
        expect(order).toEqual(order.toSorted((a, b) => a - b))
        expect(mockResumeWebViews).toHaveBeenCalledTimes(1)
    })

    it('lets pages mount again when their data could not be cleared', async () => {
        mockClearWebViewData.mockRejectedValueOnce(new Error('no web view'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockResumeWebViews).toHaveBeenCalledTimes(1)
    })

    it('finishes the wipe when the browser data clear fails and no retry can be saved', async () => {
        mockClearWebViewData.mockRejectedValueOnce(new Error('no web view'))
        mockSetItem.mockImplementationOnce(mockSetItem.getMockImplementation()!)
        mockSetItem.mockImplementationOnce(() => {
            throw new Error('disk full')
        })
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockSetItem).toHaveBeenCalledTimes(2)
        expect(mockDestroyVault).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBeNull()
    })

    const wipeWithBrowserDataLeft = async () => {
        mockClearWebViewData.mockRejectedValueOnce(new Error('no web view'))
        const { result } = renderHook(() => useDeleteAllData())
        await act(async () => {
            await result.current.deleteAllData()
        })
        mockClearWebViewData.mockClear()
    }

    it('clears the in-app browser data at the next launch only after a failure', async () => {
        const { result } = renderHook(() => useDeleteAllData())
        await act(async () => {
            await result.current.deleteAllData()
        })
        mockClearWebViewData.mockClear()

        await retryWebViewDataClear()

        expect(mockClearWebViewData).not.toHaveBeenCalled()
    })

    it('tries the in-app browser data again at the launch after a retry that failed', async () => {
        await wipeWithBrowserDataLeft()
        mockClearWebViewData.mockRejectedValueOnce(new Error('no web view'))

        await retryWebViewDataClear()
        await retryWebViewDataClear()

        expect(mockClearWebViewData).toHaveBeenCalledTimes(2)
    })

    it('tries the in-app browser data again after a retry the launch was killed in', async () => {
        await wipeWithBrowserDataLeft()
        mockClearWebViewData.mockReturnValueOnce(new Promise(() => {}))

        void retryWebViewDataClear()
        await retryWebViewDataClear()

        expect(mockClearWebViewData).toHaveBeenCalledTimes(2)
    })

    it('stops retrying once the in-app browser data is cleared', async () => {
        await wipeWithBrowserDataLeft()

        await retryWebViewDataClear()
        await retryWebViewDataClear()

        expect(mockClearWebViewData).toHaveBeenCalledTimes(1)
    })

    it('gives up on the in-app browser data after three retries, and says so', async () => {
        await wipeWithBrowserDataLeft()
        mockClearWebViewData.mockRejectedValue(new Error('no web view'))

        try {
            for (let launch = 0; launch < 5; launch++) {
                await retryWebViewDataClear()
            }
        } finally {
            mockClearWebViewData.mockResolvedValue(undefined)
        }

        expect(mockClearWebViewData).toHaveBeenCalledTimes(3)
        expect(kvItems.has('web-view-clear-pending')).toBe(false)
        expect(logger.error).toHaveBeenCalledWith(
            'Gave up clearing the in-app browser data',
        )
    })

    it('removes the v1 session keys and the shared files even when no connection could be ended', async () => {
        mockUseOptionalConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })
        mockDisconnectAll.mockRejectedValueOnce(new Error('no answer'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockClearWalletConnectV1Storage).toHaveBeenCalledTimes(1)
        expect(mockClearStagedFiles).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBeNull()
    })

    it('deletes the saved query cache before storage is compacted', async () => {
        kvItems.set('REACT_QUERY_OFFLINE_CACHE', 'saved-cache')
        let savedAtTrim: unknown = 'not compacted'
        mockTrim.mockImplementationOnce(() => {
            savedAtTrim = mockGetItem('REACT_QUERY_OFFLINE_CACHE')
        })
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(savedAtTrim).toBeNull()
    })

    it('marks the wipe pending before destroying anything and clears the mark once it ends', async () => {
        const { result } = renderHook(() => useDeleteAllData())
        let pendingAtKeystoreClear: unknown
        mockClearKeystore.mockImplementationOnce(async () => {
            pendingAtKeystoreClear = readPendingWipe()
        })

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockSetItem.mock.invocationCallOrder[0]).toBeLessThan(
            mockCancelQueries.mock.invocationCallOrder[0],
        )
        expect(pendingAtKeystoreClear).toBe('delete-all')
        expect(readPendingWipe()).toBeNull()
        expect(mockTrim).toHaveBeenCalled()
    })

    it('denies analytics before marking the wipe and asks again after a full wipe', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDenyAnalyticsConsent).toHaveBeenCalledTimes(1)
        expect(
            mockDenyAnalyticsConsent.mock.invocationCallOrder[0],
        ).toBeLessThan(mockSetItem.mock.invocationCallOrder[0]!)
    })

    it('denies analytics again once a duress wipe cleared the stores', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.wipeAllUserData('duress')
        })

        expect(mockDenyAnalyticsConsent).toHaveBeenCalledTimes(2)
        expect(
            mockDenyAnalyticsConsent.mock.invocationCallOrder[1],
        ).toBeGreaterThan((clearAllStores as Mock).mock.invocationCallOrder[0]!)
    })

    it('leaves a duress wipe pending for the caller to clear once the decoy exists', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.wipeAllUserData('duress')
        })

        expect(readPendingWipe()).toBe('duress')
        clearPendingWipe()
        expect(readPendingWipe()).toBeNull()
    })

    it('clears the visible accounts and still removes local data when clearing the PIN fails', async () => {
        mockSavePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })

        expect(mockAccountsResetState).toHaveBeenCalledTimes(1)
        expect(mockAccountsClearStorage).toHaveBeenCalledTimes(1)
        expect(mockClearDatabase).toHaveBeenCalledTimes(1)
        expect(mockDestroyVault).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBe('delete-all')
    })

    it('keeps a failed duress wipe pending without raising the recovery screen', async () => {
        mockSavePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(
                result.current.wipeAllUserData('duress'),
            ).rejects.toThrow('Some wallet data could not be cleared')
        })

        expect(readPendingWipe()).toBe('duress')
        expect(useWipeRecoveryStore.getState()).toBe(false)
    })

    it('finishes a pending duress wipe without a decoy and clears the mark', async () => {
        kvItems.set('wipe-in-progress', 'duress')
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.finishPendingWipe()
        })

        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(readPendingWipe()).toBeNull()
    })

    it('keeps the mark when finishing the pending wipe fails', async () => {
        kvItems.set('wipe-in-progress', 'duress')
        mockSavePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.finishPendingWipe()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })

        expect(readPendingWipe()).toBe('duress')
    })

    it('wipes nothing when no wipe is pending', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.finishPendingWipe()
        })

        expect(mockClearKeystore).not.toHaveBeenCalled()
    })

    it('treats an unrecognised mark as a full wipe', () => {
        kvItems.set('wipe-in-progress', 'something-else')

        expect(readPendingWipe()).toBe('delete-all')
    })

    it('should clear accounts store when clearAccountsStore is called', () => {
        clearAccountsStore()

        expect(mockAccountsResetState).toHaveBeenCalledTimes(1)
        expect(mockAccountsClearStorage).toHaveBeenCalledTimes(1)
    })

    it('should not delete keys if id is missing', async () => {
        ;(useKMS as Mock).mockReturnValue({
            keys: new Map([
                ['undefined-key', { id: undefined }],
                ['key-1', { id: 'key-1' }],
            ]),
            deleteKey: mockDeleteKey,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDeleteKey).toHaveBeenCalledTimes(1)
        expect(mockDeleteKey).toHaveBeenCalledWith('key-1')
    })

    it('should continue if deleteDevices fails', async () => {
        mockDeleteDevices.mockRejectedValue(new Error('Network error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    it('should continue if deleteKey fails', async () => {
        mockDeleteKey.mockRejectedValueOnce(new Error('Key deletion error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDeleteKey).toHaveBeenCalled()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    it('should handle missing queryClient gracefully', async () => {
        ;(useQueryClient as Mock).mockReturnValue(null)

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockCancelQueries).not.toHaveBeenCalled()
        expect(mockRemoveQueries).not.toHaveBeenCalled()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    it('should handle missing keys gracefully', async () => {
        ;(useKMS as Mock).mockReturnValue({
            keys: null,
            deleteKey: mockDeleteKey,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDeleteKey).not.toHaveBeenCalled()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    // The credential providers keep their own copy of the master key, parent
    // key id, and stored credentials (iOS app-group/keychain, Android MMKV) —
    // none of it dies with the keystore, so the wipe must clear it explicitly.
    it('clears the native passkey autofill state', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockClearPasskeyCredentials).toHaveBeenCalledTimes(1)
    })

    it('completes the wipe and clears the marker when native passkey clearing fails', async () => {
        mockClearPasskeyCredentials.mockRejectedValueOnce(
            new Error('native passkey clear error'),
        )

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(readPendingWipe()).toBeNull()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
        expect(logger.error).toHaveBeenCalledWith(
            'Failed to clear native passkey autofill state',
            expect.anything(),
        )
    })

    // iOS `clearCredentials` ends with an identity-store sync that rejects
    // with `storeDisabled` when the user never enabled Pera as a provider —
    // the state clearing itself has already completed by then, so this is an
    // expected state on every such erase, not a fault for the crash reporter.
    it('does not report an error when the identity store is disabled during the passkey clear', async () => {
        mockClearPasskeyCredentials.mockRejectedValueOnce(
            new Error(
                'The operation couldn’t be completed. (ASCredentialIdentityStoreErrorDomain error 1.)',
            ),
        )

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(logger.error).not.toHaveBeenCalledWith(
            'Failed to clear native passkey autofill state',
            expect.anything(),
        )
        expect(logger.warn).toHaveBeenCalled()
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
    })

    it('finishes the other steps and keeps the marker when the keystore clear fails', async () => {
        mockClearKeystore.mockRejectedValueOnce(new Error('Keystore error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })

        expect(readPendingWipe()).toBe('delete-all')
        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(mockClearPasskeyCredentials).toHaveBeenCalledTimes(1)
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    // The duress wipe runs from `AutoLockGuard`, which sits ABOVE
    // `ConnectionsProvider`, so this is a real production path. The registry
    // sweep must be skipped without throwing, and the rest of the wipe must
    // still run.
    it('skips the registry sweep and still completes the wipe when no connection registry is mounted', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDisconnectAll).not.toHaveBeenCalled()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    // The duress wipe's real shape: no provider above the call site, but the
    // app has one mounted elsewhere in the tree, so the v1 sockets and their
    // session keys are live and only `disconnectAll` says goodbye to the peer
    // — `store.clear()` alone leaves the dApp with a dead session it still
    // believes in.
    it('sweeps the active registry when no provider is mounted above the caller', async () => {
        mockGetActiveConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDisconnectAll).toHaveBeenCalledTimes(1)
        expect(mockClearConnections).toHaveBeenCalledTimes(1)
    })

    it('prefers the context registry over the module-level one', async () => {
        const contextDisconnectAll = vi.fn().mockResolvedValue(undefined)
        mockUseOptionalConnectionRegistry.mockReturnValue({
            disconnectAll: contextDisconnectAll,
        })
        mockGetActiveConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(contextDisconnectAll).toHaveBeenCalledTimes(1)
        expect(mockDisconnectAll).not.toHaveBeenCalled()
    })

    // The backstop for exactly the path above. Connection records are NOT in
    // the `clearAllStores` registry the legacy WalletConnect blob was in, so
    // without this clear a duress wipe — which never has a registry to sweep
    // with — would leave every paired dApp on disk.
    it('clears the connections store even when no registry is mounted', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDisconnectAll).not.toHaveBeenCalled()
        expect(mockClearConnections).toHaveBeenCalledTimes(1)
    })

    it('clears the connections store after sweeping a mounted registry', async () => {
        mockUseOptionalConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        // Peers are notified first, then the records go — a clear that ran
        // first would leave `disconnectAll` with nothing to enumerate.
        expect(mockDisconnectAll).toHaveBeenCalledTimes(1)
        expect(mockClearConnections).toHaveBeenCalledTimes(1)
        expect(mockDisconnectAll.mock.invocationCallOrder[0]).toBeLessThan(
            mockClearConnections.mock.invocationCallOrder[0],
        )
    })

    it('removes the legacy WalletConnect blob, which holds plaintext session keys', async () => {
        // The importer deletes the blob only after a fully clean pass, so an
        // import that never completed would survive the wipe and re-import
        // into a wallet with none of its accounts.
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockRemoveItem).toHaveBeenCalledWith('wallet-connect-store')
        // The marker guards re-import; left behind it would outlive the blob.
        expect(mockRemoveItem).toHaveBeenCalledWith(
            'wallet-connect-store:imported',
        )
    })

    it('clears the WalletConnect v2 namespace, which holds every symKey and the client seed', async () => {
        // `disconnectAll` removes each session's symKey but never the seed or
        // an unsettled pairing, and no store registers the `wc2:` prefix with
        // `clearAllStores`. Last of all, after `clearAllStores` has reopened
        // the migration gate: that is what tears the handler down, and a live
        // client writes its in-memory keychain back over an earlier clear.
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockClearWalletConnectV2Storage).toHaveBeenCalledTimes(1)
        expect(mockClearWalletConnectV2Storage).toHaveBeenCalledWith(
            mockKeyValueStorage,
        )
        expect(
            (clearAllStores as Mock).mock.invocationCallOrder[0],
        ).toBeLessThan(
            mockClearWalletConnectV2Storage.mock.invocationCallOrder[0],
        )
    })

    it('clears the WalletConnect v2 storage before a replacement client can start', async () => {
        const calls: string[] = []
        ;(clearAllStores as Mock).mockImplementationOnce(() => {
            void Promise.resolve().then(() => calls.push('replacement'))
        })
        mockClearWalletConnectV2Storage.mockImplementationOnce(() => {
            calls.push('clear')
        })

        const { result } = renderHook(() => useDeleteAllData())
        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(calls).toEqual(['clear', 'replacement'])
    })

    it('completes the wipe and clears the marker when the WalletConnect v2 namespace cannot be cleared', async () => {
        mockClearWalletConnectV2Storage.mockImplementationOnce(() => {
            throw new Error('mmkv gone')
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(readPendingWipe()).toBeNull()
        expect(logger.error).toHaveBeenCalledWith(
            'Failed to clear the WalletConnect v2 storage',
            { error: expect.any(Error) },
        )
    })

    it('destroys the vault as the last step, after every other clear', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDestroyVault).toHaveBeenCalledOnce()
        const vaultOrder = mockDestroyVault.mock.invocationCallOrder[0]
        for (const step of [
            mockClearKeystore,
            mockSavePin,
            mockClearDatabase,
            clearAllStores as Mock,
            mockClearWalletConnectV2Storage,
        ]) {
            expect(step.mock.invocationCallOrder[0]).toBeLessThan(vaultOrder)
        }
    })

    it('reports failure and keeps the marker when destroying the vault fails', async () => {
        mockDestroyVault.mockRejectedValueOnce(new Error('storage gone'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })
        expect(readPendingWipe()).toBe('delete-all')
        expect(logger.error).toHaveBeenCalledWith(
            'Failed to destroy the vault',
            { error: expect.any(Error) },
        )
    })

    it('completes the wipe and clears the marker when clearing connections fails', async () => {
        mockClearConnections.mockRejectedValueOnce(new Error('store locked'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(readPendingWipe()).toBeNull()
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    it('calls registry.disconnectAll when a connection registry is mounted', async () => {
        mockUseOptionalConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDisconnectAll).toHaveBeenCalledTimes(1)
    })

    // Independently guarded: an unreachable peer must not skip the rest of
    // the wipe.
    it('continues the wipe when the connection registry sweep fails', async () => {
        mockUseOptionalConnectionRegistry.mockReturnValue({
            disconnectAll: mockDisconnectAll,
        })
        mockDisconnectAll.mockRejectedValueOnce(new Error('peer unreachable'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDisconnectAll).toHaveBeenCalledTimes(1)
        expect(mockDeleteDevices).toHaveBeenCalledTimes(1)
    })

    it('continues the wipe when saying goodbye to a peer never settles', async () => {
        vi.useFakeTimers()
        try {
            mockUseOptionalConnectionRegistry.mockReturnValue({
                disconnectAll: mockDisconnectAll,
            })
            mockDisconnectAll.mockReturnValueOnce(new Promise(() => {}))

            const { result } = renderHook(() => useDeleteAllData())

            await act(async () => {
                void result.current.deleteAllData()
                await vi.advanceTimersByTimeAsync(3000)
            })

            expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
            expect(readPendingWipe()).toBeNull()
        } finally {
            vi.useRealTimers()
        }
    })

    it('completes the wipe and clears the marker when the database clear fails', async () => {
        mockClearDatabase.mockRejectedValueOnce(new Error('DB clear error'))

        const { result } = renderHook(() => useDeleteAllData())

        let outcome: unknown
        await act(async () => {
            outcome = await result.current.deleteAllData()
        })

        expect(outcome).toEqual({ hasLeftoverData: true })
        expect(readPendingWipe()).toBeNull()
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
    })

    it('completes the wipe and clears the marker when discarding the kept database copies fails', async () => {
        mockDiscardKeptDatabase.mockRejectedValueOnce(new Error('disk error'))

        const { result } = renderHook(() => useDeleteAllData())

        let outcome: unknown
        await act(async () => {
            outcome = await result.current.deleteAllData()
        })

        expect(outcome).toEqual({ hasLeftoverData: true })
        expect(readPendingWipe()).toBeNull()
        expect(mockResetLegacyData).toHaveBeenCalledTimes(1)
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
    })

    it('completes the wipe and clears the marker when resetting legacy migration data fails', async () => {
        mockResetLegacyData.mockRejectedValueOnce(
            new Error('legacy reset error'),
        )

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(readPendingWipe()).toBeNull()
        expect(useWipeRecoveryStore.getState()).toBe(false)
        expect(clearAllStores).toHaveBeenCalledWith(KEPT_STORES)
    })

    it('reports no leftover data after a clean wipe', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        let outcome: unknown
        await act(async () => {
            outcome = await result.current.deleteAllData()
        })

        expect(outcome).toEqual({ hasLeftoverData: false })
    })

    it.each(['delete-all', 'duress'] as const)(
        'tells a %s caller of wipeAllUserData nothing about leftover data',
        async kind => {
            mockClearDatabase.mockRejectedValueOnce(new Error('DB clear error'))
            const { result } = renderHook(() => useDeleteAllData())

            let outcome: unknown = 'unset'
            await act(async () => {
                outcome = await result.current.wipeAllUserData(kind)
            })

            expect(outcome).toBeUndefined()
        },
    )
})
