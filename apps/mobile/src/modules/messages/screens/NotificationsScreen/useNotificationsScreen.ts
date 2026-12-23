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

import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useFocusEffect } from '@react-navigation/native'
import { useSelectedScope } from '@perawallet/wallet-core-chain-shared'
import {
    type PeraNotification,
    useInboxStatus,
    useNotificationsListQuery,
    useMarkNotificationsAsReadMutation,
} from '@perawallet/wallet-core-messages'
import {
    isIntegrityRequiredError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { ALGORAND_CHAIN_ID } from '@modules/algorand/chain-id'
import type { PWFlatListRef } from '@components/core'
import {
    useCounterpartyNamedNotifications,
    useNotificationPress,
    useNotificationsOnUnmutedNetworks,
} from '@modules/messages/hooks'
import { useNetworkStatus } from '@modules/network'

export type UseNotificationsScreenResult = {
    isPending: boolean
    notifications: PeraNotification[]
    isFetchingNextPage: boolean
    isRefetching: boolean
    isError: boolean
    isOffline: boolean
    isIntegrityBlocked: boolean
    keyExtractor: (item: PeraNotification) => string
    loadMoreItems: () => Promise<void>
    refetch: () => void
    handleNotificationPress: (notification: PeraNotification) => void
    canMarkAllAsRead: boolean
    /** Stays true after a tap so the row keeps its height and the list doesn't jump. */
    showMarkAllAsRead: boolean
    markAllAsRead: () => void
    listRef: RefObject<Nullable<PWFlatListRef>>
    isUnavailableOnNetwork: boolean
    isDeviceUnregistered: boolean
}

// The list is newest-first.
const newestNotificationId = (notifications: PeraNotification[]) =>
    Number(notifications[0].id)

export const useNotificationsScreen = (): UseNotificationsScreenResult => {
    const scope = useSelectedScope(ALGORAND_CHAIN_ID)
    const { hasUnreadNotifications } = useInboxStatus(scope)
    const {
        data,
        isPending,
        isPaused,
        isError,
        error,
        fetchNextPage,
        hasNextPage,
        isFetchingNextPage: isFetchingQueryNextPage,
        isRefetching,
        refetch,
        isUnavailableOnNetwork,
        isDeviceUnregistered,
    } = useNotificationsListQuery()
    const { hasInternet } = useNetworkStatus()

    const { markAsRead } = useMarkNotificationsAsReadMutation()
    const { handleNotificationPress } = useNotificationPress()

    const namedNotifications = useCounterpartyNamedNotifications(data)
    const notifications = useNotificationsOnUnmutedNetworks(namedNotifications)

    // With every loaded row hidden, by the server or by a muted network, the
    // list is empty and never fires onEndReached, so paging continues here. A
    // refetch in flight would hand fetchNextPage its own promise without
    // toggling isFetchingNextPage, so the effect waits for it to settle.
    const hasOnlyHiddenRowsSoFar =
        notifications.length === 0 && hasNextPage && !isError
    const isLoadingPastHiddenRows = hasOnlyHiddenRowsSoFar && hasInternet
    useEffect(() => {
        if (
            isLoadingPastHiddenRows &&
            !isFetchingQueryNextPage &&
            !isRefetching
        ) {
            fetchNextPage()
        }
    }, [
        isLoadingPastHiddenRows,
        isFetchingQueryNextPage,
        isRefetching,
        fetchNextPage,
    ])
    const isFetchingNextPage =
        isFetchingQueryNextPage && notifications.length > 0

    // Offline wins over a stale error: a paused, uncached fetch means there is
    // nothing to show yet, and an error surfacing while genuinely offline is
    // the same "nothing to show" situation — not a dead Retry. Mirrors the
    // charts / staking contract (docs/OFFLINE_PAUSED_STATE.md).
    const isOffline =
        isPaused || (!hasInternet && (isError || hasOnlyHiddenRowsSoFar))

    // Mark notifications as read only when leaving the screen (unmount), so the
    // per-item unread dots stay visible the whole time the user is viewing the
    // list instead of clearing the instant the screen gains focus. The cleanup
    // runs once on unmount, so we read the latest values from a ref rather than
    // closing over a stale first-render snapshot. The newest loaded row counts
    // whether or not a muted network hides it, so a hidden row can't keep the
    // unread state alive.
    const latestRef = useRef({ data, hasUnreadNotifications })
    latestRef.current = { data, hasUnreadNotifications }

    useEffect(() => {
        return () => {
            const { data, hasUnreadNotifications } = latestRef.current
            if (data.length > 0 && hasUnreadNotifications) {
                markAsRead(newestNotificationId(data))
            }
        }
    }, [markAsRead])

    const canMarkAllAsRead =
        !isUnavailableOnNetwork &&
        notifications.length > 0 &&
        (hasUnreadNotifications || notifications.some(n => n.isUnread))

    const [hasMarkedAllAsRead, setHasMarkedAllAsRead] = useState(false)
    const showMarkAllAsRead =
        canMarkAllAsRead || (hasMarkedAllAsRead && notifications.length > 0)

    const markAllAsRead = useCallback(() => {
        if (!canMarkAllAsRead) return
        setHasMarkedAllAsRead(true)
        markAsRead(newestNotificationId(data))
    }, [canMarkAllAsRead, markAsRead, data])

    const listRef = useRef<PWFlatListRef>(null)

    // On open/refocus: pull the latest notifications so freshly-created ones
    // (e.g. after a rekey) show up without a manual refresh — the tab stays
    // mounted, so it would otherwise serve stale cache — then snap to the top
    // (it would also otherwise retain its previous scroll position). Newer
    // items arriving from the refetch are revealed natively via the list's
    // maintainVisibleContentPosition autoscrollToTopThreshold.
    useFocusEffect(
        useCallback(() => {
            void refetch()
            listRef.current?.scrollToOffset({ offset: 0, animated: false })
        }, [refetch]),
    )

    const loadMoreItems = async () => {
        await fetchNextPage()
    }

    return {
        isPending: isPending || isLoadingPastHiddenRows,
        notifications,
        isFetchingNextPage,
        isRefetching,
        isError,
        isOffline,
        isIntegrityBlocked: isError && isIntegrityRequiredError(error),
        keyExtractor: (item: PeraNotification) => item.id,
        loadMoreItems,
        refetch: () => void refetch(),
        handleNotificationPress,
        canMarkAllAsRead,
        showMarkAllAsRead,
        markAllAsRead,
        listRef,
        isUnavailableOnNetwork,
        isDeviceUnregistered,
    }
}
