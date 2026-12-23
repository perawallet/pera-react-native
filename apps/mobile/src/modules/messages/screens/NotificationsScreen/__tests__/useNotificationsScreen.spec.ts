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

import { renderHook, act } from '@testing-library/react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { useNetworkStatusStore } from '@modules/network'
import {
    useCounterpartyNamedNotifications,
    useNotificationsOnUnmutedNetworks,
} from '@modules/messages/hooks'
import { useNotificationsScreen } from '../useNotificationsScreen'
import {
    useInboxStatus,
    useNotificationsListQuery,
    useMarkNotificationsAsReadMutation,
    type PeraNotification,
} from '@perawallet/wallet-core-messages'
import { IntegrityRequiredError } from '@perawallet/wallet-core-shared'

const mockMarkAsRead = vi.fn()

vi.mock('@perawallet/wallet-core-messages', () => ({
    useInboxStatus: vi.fn(),
    useNotificationsListQuery: vi.fn(),
    useMarkNotificationsAsReadMutation: vi.fn(),
}))

vi.mock('@modules/messages/hooks', () => ({
    useNotificationPress: () => ({ handleNotificationPress: vi.fn() }),
    useCounterpartyNamedNotifications: vi.fn(
        (notifications: PeraNotification[]) => notifications,
    ),
    useNotificationsOnUnmutedNetworks: vi.fn(
        (notifications: PeraNotification[]) => notifications,
    ),
}))

const notification = (id: string): PeraNotification =>
    ({ id }) as unknown as PeraNotification

const mockList = (
    notifications: PeraNotification[],
    overrides: {
        isRefetching?: boolean
        refetch?: () => void
        isUnavailableOnNetwork?: boolean
        isDeviceUnregistered?: boolean
        isPaused?: boolean
        isError?: boolean
        error?: unknown
        hasNextPage?: boolean
        isFetchingNextPage?: boolean
        fetchNextPage?: () => void
        isPending?: boolean
    } = {},
) =>
    vi.mocked(useNotificationsListQuery).mockReturnValue({
        data: notifications,
        isPending: false,
        fetchNextPage: vi.fn(),
        isFetchingNextPage: false,
        isRefetching: false,
        refetch: vi.fn(),
        ...overrides,
    } as unknown as ReturnType<typeof useNotificationsListQuery>)

describe('useNotificationsScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        useNetworkStatusStore.getState().setHasInternet(true)
        vi.mocked(useMarkNotificationsAsReadMutation).mockReturnValue({
            markAsRead: mockMarkAsRead,
            isUnavailableOnNetwork: false,
        })
        vi.mocked(useInboxStatus).mockReturnValue({
            hasUnreadItems: true,
            hasUnreadInboxItems: false,
            hasUnreadNotifications: true,
            unreadInboxCount: 0,
            isUnavailableOnNetwork: false,
        })
    })

    it('does not mark notifications as read while the screen is mounted', () => {
        mockList([notification('42'), notification('41')])

        renderHook(() => useNotificationsScreen())

        expect(mockMarkAsRead).not.toHaveBeenCalled()
    })

    it('marks the latest notification as read on unmount', () => {
        mockList([notification('42'), notification('41')])

        const { unmount } = renderHook(() => useNotificationsScreen())
        unmount()

        expect(mockMarkAsRead).toHaveBeenCalledTimes(1)
        expect(mockMarkAsRead).toHaveBeenCalledWith(42)
    })

    it('does not mark as read on unmount when there are no unread notifications', () => {
        vi.mocked(useInboxStatus).mockReturnValue({
            hasUnreadItems: false,
            hasUnreadInboxItems: false,
            hasUnreadNotifications: false,
            unreadInboxCount: 0,
            isUnavailableOnNetwork: false,
        })
        mockList([notification('42')])

        const { unmount } = renderHook(() => useNotificationsScreen())
        unmount()

        expect(mockMarkAsRead).not.toHaveBeenCalled()
    })

    it('refetches the notifications list when refresh is triggered', () => {
        const mockRefetch = vi.fn()
        mockList([notification('42')], { refetch: mockRefetch })

        const { result } = renderHook(() => useNotificationsScreen())

        act(() => {
            result.current.refetch()
        })

        expect(mockRefetch).toHaveBeenCalledTimes(1)
    })

    it('surfaces the refetching state of the notifications query', () => {
        mockList([notification('42')], { isRefetching: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isRefetching).toBe(true)
    })

    it('does not mark as read on unmount when the list is empty', () => {
        mockList([])

        const { unmount } = renderHook(() => useNotificationsScreen())
        unmount()

        expect(mockMarkAsRead).not.toHaveBeenCalled()
    })

    it('lists the notifications with their counterparties named', () => {
        const fetched = [notification('42')]
        const named = [{ id: '42', message: 'named' } as PeraNotification]
        mockList(fetched)
        vi.mocked(useCounterpartyNamedNotifications).mockReturnValueOnce(named)

        const { result } = renderHook(() => useNotificationsScreen())

        expect(useCounterpartyNamedNotifications).toHaveBeenCalledWith(fetched)
        expect(result.current.notifications).toBe(named)
    })

    describe('when a muted network hides rows', () => {
        const hideAll = () =>
            vi
                .mocked(useNotificationsOnUnmutedNetworks)
                .mockImplementation(() => [])

        afterEach(() => {
            vi.mocked(useNotificationsOnUnmutedNetworks).mockImplementation(
                notifications => notifications,
            )
        })

        it('lists only the rows the muted networks leave', () => {
            const visible = [notification('41')]
            mockList([notification('42'), notification('41')])
            vi.mocked(useNotificationsOnUnmutedNetworks).mockReturnValueOnce(
                visible,
            )

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.notifications).toBe(visible)
        })

        it('keeps loading pages while every loaded row is hidden', () => {
            hideAll()
            const fetchNextPage = vi.fn()
            mockList([notification('42')], { hasNextPage: true, fetchNextPage })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).toHaveBeenCalledTimes(1)
            expect(result.current.isPending).toBe(true)
        })

        it('waits for a page in flight before asking for another', () => {
            hideAll()
            const fetchNextPage = vi.fn()
            mockList([notification('42')], {
                hasNextPage: true,
                isFetchingNextPage: true,
                fetchNextPage,
            })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
            expect(result.current.isFetchingNextPage).toBe(false)
        })

        it('pages on once a refetch in flight settles', () => {
            hideAll()
            const fetchNextPage = vi.fn()
            mockList([notification('42')], {
                hasNextPage: true,
                isRefetching: true,
                fetchNextPage,
            })
            const { rerender } = renderHook(() => useNotificationsScreen())
            expect(fetchNextPage).not.toHaveBeenCalled()

            mockList([notification('42')], {
                hasNextPage: true,
                isRefetching: false,
                fetchNextPage,
            })
            rerender()

            expect(fetchNextPage).toHaveBeenCalledTimes(1)
        })

        it.each([
            ['there is no next page', { hasNextPage: false }],
            ['the query failed', { hasNextPage: true, isError: true }],
        ])('does not page on when %s', (_case, overrides) => {
            hideAll()
            const fetchNextPage = vi.fn()
            mockList([notification('42')], { fetchNextPage, ...overrides })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
            expect(result.current.isPending).toBe(false)
        })

        it('does not page on while offline', () => {
            hideAll()
            useNetworkStatusStore.getState().setHasInternet(false)
            const fetchNextPage = vi.fn()
            mockList([notification('42')], { hasNextPage: true, fetchNextPage })

            renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
        })

        it('does not auto-page while rows are visible', () => {
            const fetchNextPage = vi.fn()
            mockList([notification('42')], { hasNextPage: true, fetchNextPage })

            renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
        })

        it('marks read by the newest loaded row on unmount, hidden or not', () => {
            vi.mocked(useNotificationsOnUnmutedNetworks).mockReturnValue([
                notification('41'),
            ])
            mockList([notification('42'), notification('41')])

            const { unmount } = renderHook(() => useNotificationsScreen())
            unmount()

            expect(mockMarkAsRead).toHaveBeenCalledWith(42)
        })

        it('marks read by the newest loaded row for mark all', () => {
            vi.mocked(useNotificationsOnUnmutedNetworks).mockReturnValue([
                notification('41'),
            ])
            mockList([notification('42'), notification('41')])

            const { result } = renderHook(() => useNotificationsScreen())
            act(() => {
                result.current.markAllAsRead()
            })

            expect(mockMarkAsRead).toHaveBeenCalledWith(42)
        })
    })

    describe('when the server left every loaded page empty', () => {
        it('keeps loading, not empty, while older pages remain', () => {
            const fetchNextPage = vi.fn()
            mockList([], { hasNextPage: true, fetchNextPage })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).toHaveBeenCalledTimes(1)
            expect(result.current.isPending).toBe(true)
        })

        it('asks again after a page that was empty too', () => {
            const fetchNextPage = vi.fn()
            const next = { hasNextPage: true, fetchNextPage }
            mockList([], next)
            const { rerender } = renderHook(() => useNotificationsScreen())
            mockList([], { ...next, isFetchingNextPage: true })
            rerender()
            expect(fetchNextPage).toHaveBeenCalledTimes(1)

            mockList([], next)
            rerender()

            expect(fetchNextPage).toHaveBeenCalledTimes(2)
        })

        it('is empty once there is no older page', () => {
            const fetchNextPage = vi.fn()
            mockList([], { hasNextPage: false, fetchNextPage })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
            expect(result.current.isPending).toBe(false)
        })

        it('is offline, not empty, when the connection drops before the older pages', () => {
            useNetworkStatusStore.getState().setHasInternet(false)
            const fetchNextPage = vi.fn()
            mockList([], { hasNextPage: true, fetchNextPage })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(fetchNextPage).not.toHaveBeenCalled()
            expect(result.current.isOffline).toBe(true)
        })
    })

    it('forwards isUnavailableOnNetwork from the notifications list query', () => {
        mockList([], { isUnavailableOnNetwork: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isUnavailableOnNetwork).toBe(true)
    })

    it('forwards isDeviceUnregistered from the notifications list query', () => {
        mockList([], { isDeviceUnregistered: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isDeviceUnregistered).toBe(true)
    })

    it('flags offline while the list query is paused', () => {
        mockList([], { isPaused: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isOffline).toBe(true)
    })

    it('flags offline for an error on a device with no internet', () => {
        useNetworkStatusStore.getState().setHasInternet(false)
        mockList([], { isError: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isOffline).toBe(true)
    })

    it('keeps an online error as an error, not offline', () => {
        mockList([], { isError: true })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isOffline).toBe(false)
        expect(result.current.isError).toBe(true)
    })

    it.each([
        ['an integrity refusal', true],
        ['any other failure', false],
    ])('flags the integrity arm for %s', (_case, isRefusal) => {
        mockList([], {
            isError: true,
            error: isRefusal
                ? new IntegrityRequiredError({
                      code: 'APP_INTEGRITY_TOKEN_REQUIRED',
                      status: 403,
                      hadToken: false,
                  })
                : new Error('boom'),
        })

        const { result } = renderHook(() => useNotificationsScreen())

        expect(result.current.isIntegrityBlocked).toBe(isRefusal)
    })

    describe('mark all as read', () => {
        const readStatus = {
            hasUnreadItems: false,
            hasUnreadInboxItems: false,
            hasUnreadNotifications: false,
            unreadInboxCount: 0,
            isUnavailableOnNetwork: false,
        }

        it('marks up to the newest notification as read', () => {
            mockList([notification('42'), notification('41')])

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.canMarkAllAsRead).toBe(true)
            act(() => {
                result.current.markAllAsRead()
            })

            expect(mockMarkAsRead).toHaveBeenCalledWith(42)
        })

        it('is offered for an unread row even when the status says otherwise', () => {
            vi.mocked(useInboxStatus).mockReturnValue(readStatus)
            mockList([{ id: '42', isUnread: true } as PeraNotification])

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.canMarkAllAsRead).toBe(true)
        })

        it('is hidden and inert when nothing is unread', () => {
            vi.mocked(useInboxStatus).mockReturnValue(readStatus)
            mockList([{ id: '42', isUnread: false } as PeraNotification])

            const { result } = renderHook(() => useNotificationsScreen())
            act(() => {
                result.current.markAllAsRead()
            })

            expect(result.current.canMarkAllAsRead).toBe(false)
            expect(mockMarkAsRead).not.toHaveBeenCalled()
        })

        it('is hidden when the list is empty', () => {
            mockList([])

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.canMarkAllAsRead).toBe(false)
        })

        it('keeps the row after a tap so the list does not jump', () => {
            mockList([notification('42')])
            const { result, rerender } = renderHook(() =>
                useNotificationsScreen(),
            )

            act(() => {
                result.current.markAllAsRead()
            })
            vi.mocked(useInboxStatus).mockReturnValue(readStatus)
            mockList([{ id: '42', isUnread: false } as PeraNotification])
            rerender()

            expect(result.current.canMarkAllAsRead).toBe(false)
            expect(result.current.showMarkAllAsRead).toBe(true)
        })

        it('shows no row when nothing was unread', () => {
            vi.mocked(useInboxStatus).mockReturnValue(readStatus)
            mockList([{ id: '42', isUnread: false } as PeraNotification])

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.showMarkAllAsRead).toBe(false)
        })

        it('is hidden on a network without notifications', () => {
            mockList([notification('42')], { isUnavailableOnNetwork: true })

            const { result } = renderHook(() => useNotificationsScreen())

            expect(result.current.canMarkAllAsRead).toBe(false)
        })
    })
})
