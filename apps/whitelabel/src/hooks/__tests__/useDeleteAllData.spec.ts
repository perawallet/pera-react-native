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
    hasPendingWipe,
} from '@hooks/useDeleteAllData'
import { useKMS } from '@perawallet/wallet-core-kms'
import { usePinCode } from '@perawallet/wallet-core-security'
import { useQueryClient } from '@tanstack/react-query'
import { clearAllStores } from '@perawallet/wallet-core-shared'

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

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        keyValueStorage: {
            removeItem: mockRemoveItem,
            setItem: mockSetItem,
            getItem: mockGetItem,
            trim: mockTrim,
        },
    }),
    clearKeystore: (...args: unknown[]) => mockClearKeystore(...args),
}))

vi.mock('@perawallet/wallet-core-database', () => ({
    clearDatabase: (...args: unknown[]) => mockClearDatabase(...args),
}))

vi.mock('@perawallet/wallet-core-shared', () => ({
    logger: { api: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() },
    clearAllStores: vi.fn(),
}))

vi.mock('@tanstack/react-query', () => ({
    useQueryClient: vi.fn(),
}))

const { mockAccountsResetState, mockAccountsClearStorage } = vi.hoisted(() => ({
    mockAccountsResetState: vi.fn(),
    mockAccountsClearStorage: vi.fn(),
}))
vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: Object.assign(vi.fn(), {
        getState: () => ({ resetState: mockAccountsResetState }),
        persist: { clearStorage: mockAccountsClearStorage },
    }),
}))

describe('useDeleteAllData', () => {
    const mockDeleteKey = vi.fn()
    const mockRemoveQueries = vi.fn()
    const mockCancelQueries = vi.fn().mockResolvedValue(undefined)
    const mockSavePin = vi.fn().mockResolvedValue(undefined)

    beforeEach(() => {
        kvItems.clear()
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
    })

    it('should delete keys, clear PIN, and clear ALL stores including accounts', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockRemoveQueries).toHaveBeenCalledTimes(1)
        expect(mockRemoveItem).toHaveBeenCalledWith('reactQuery')
        expect(mockDeleteKey).toHaveBeenCalledTimes(2)
        expect(mockDeleteKey).toHaveBeenCalledWith('key-1')
        expect(mockDeleteKey).toHaveBeenCalledWith('key-2')
        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(mockSavePin).toHaveBeenCalledWith(null)
        // Wipe must empty the live DB in place — never close/delete/reopen the
        // connection, which would free the native handle out from under any
        // in-flight statement and crash libexpo-sqlite.so.
        expect(mockClearDatabase).toHaveBeenCalledTimes(1)
        expect(clearAllStores).toHaveBeenCalledWith()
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

    it('marks the wipe pending before destroying anything and clears the mark once it ends', async () => {
        const { result } = renderHook(() => useDeleteAllData())
        let isPendingAtKeystoreClear = false
        mockClearKeystore.mockImplementationOnce(async () => {
            isPendingAtKeystoreClear = hasPendingWipe()
        })

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockSetItem.mock.invocationCallOrder[0]).toBeLessThan(
            mockCancelQueries.mock.invocationCallOrder[0],
        )
        expect(isPendingAtKeystoreClear).toBe(true)
        expect(hasPendingWipe()).toBe(false)
        expect(mockTrim).toHaveBeenCalled()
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
        expect(hasPendingWipe()).toBe(true)
    })

    it('finishes a pending wipe and clears the mark', async () => {
        kvItems.set('wipe-in-progress', 'delete-all')
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.finishPendingWipe()
        })

        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(hasPendingWipe()).toBe(false)
    })

    it('keeps the mark when finishing the pending wipe fails', async () => {
        kvItems.set('wipe-in-progress', 'delete-all')
        mockSavePin.mockRejectedValueOnce(new Error('keystore busy'))
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.finishPendingWipe()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })

        expect(hasPendingWipe()).toBe(true)
    })

    it('wipes nothing when no wipe is pending', async () => {
        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.finishPendingWipe()
        })

        expect(mockClearKeystore).not.toHaveBeenCalled()
    })

    // Any value resumes: an unknown marker still means a wipe was cut short.
    it('treats any mark as a pending wipe', () => {
        kvItems.set('wipe-in-progress', 'duress')

        expect(hasPendingWipe()).toBe(true)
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

    it('should continue if deleteKey fails', async () => {
        mockDeleteKey.mockRejectedValueOnce(new Error('Key deletion error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockDeleteKey).toHaveBeenCalled()
        expect(clearAllStores).toHaveBeenCalledWith()
    })

    it('should handle missing queryClient gracefully', async () => {
        ;(useQueryClient as Mock).mockReturnValue(null)

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(mockCancelQueries).not.toHaveBeenCalled()
        expect(mockRemoveQueries).not.toHaveBeenCalled()
        expect(clearAllStores).toHaveBeenCalledWith()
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
        expect(clearAllStores).toHaveBeenCalledWith()
    })

    it('finishes the other steps and keeps the marker when the keystore clear fails', async () => {
        mockClearKeystore.mockRejectedValueOnce(new Error('Keystore error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await expect(result.current.deleteAllData()).rejects.toThrow(
                'Some wallet data could not be cleared',
            )
        })

        expect(hasPendingWipe()).toBe(true)
        expect(mockClearKeystore).toHaveBeenCalledTimes(1)
        expect(mockSavePin).toHaveBeenCalledWith(null)
        expect(clearAllStores).toHaveBeenCalledWith()
    })

    it('completes the wipe and clears the marker when the database clear fails', async () => {
        mockClearDatabase.mockRejectedValueOnce(new Error('DB clear error'))

        const { result } = renderHook(() => useDeleteAllData())

        await act(async () => {
            await result.current.deleteAllData()
        })

        expect(hasPendingWipe()).toBe(false)
        expect(clearAllStores).toHaveBeenCalledWith()
    })
})
