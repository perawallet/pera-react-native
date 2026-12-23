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

import { useCallback } from 'react'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import {
    useAnyEnabledChainHasCapability,
    useWalletDeployment,
} from '@perawallet/wallet-core-chain-shared'
import { useInfiniteQuery, type InfiniteData } from '@tanstack/react-query'
import {
    fetchNotificationList,
    type NotificationResponse,
    type NotificationsListResponse,
} from '../api/notifications'
import type { PeraNotification } from '../models'
import { renderNotificationMessage } from '../messageTemplate'
import { getNotificationsListQueryKey } from './querykeys'
import { getQueryRenderState } from '@perawallet/wallet-core-shared'
import type { Maybe, Nullable, Optional } from '@perawallet/wallet-core-shared'

const mapNotificationResponseToNotification = (
    response: NotificationResponse,
): PeraNotification => {
    const templated = {
        type: response.type,
        messageTemplate: response.message,
        messageArguments: response.arguments ?? {},
    }
    return {
        ...templated,
        id: response.id,
        accountAddress: response.account_address,
        message: renderNotificationMessage(templated),
        url: response.url,
        createdAt: new Date(response.creation_datetime),
        isUnread: response.is_unread,
        icon: response.icon ?? null,
    }
}

const extractCursor = (url: Nullable<string>): Maybe<string> => {
    if (!url) return undefined
    try {
        // The API's last page can carry `next` with an EMPTY `?cursor=`.
        // `''` is not nullish, and React Query reads any non-nullish page
        // param as "there is a next page" — so `?? undefined` alone loops
        // page one forever (one request per onEndReached tick, spinner
        // pinned). Empty must collapse to undefined.
        return new URL(url).searchParams.get('cursor') || undefined
    } catch {
        return undefined
    }
}

// The server drops the rows it hides after it cuts the page, so a page can come
// back empty with older ones behind it. Bounds one fetch, a refetch of several
// loaded pages included; the screen asks again past it.
const MAX_EMPTY_PAGES = 10

type NotificationsPage = NotificationsListResponse & {
    /** Empty pages its fetch had read by then; absent on a page an older version persisted. */
    emptyReads?: number
}

/** `''` for the newest page. */
type PageParam = '' | { next: Nullable<string>; emptyReads: number }

export type UseNotificationsListQueryResult = {
    data: PeraNotification[]
    isPending: boolean
    /** Paused by offline `networkMode: 'online'` gating with nothing cached — render the offline surface, not a spinner (docs/OFFLINE_PAUSED_STATE.md). */
    isPaused: boolean
    /** The fetch failed while the query was allowed to run — pair with a retry affordance. */
    isError: boolean
    /** The failure behind `isError`, for callers that branch on its kind (an integrity refusal); null otherwise. */
    error: unknown
    isFetchingNextPage: boolean
    isRefetching: boolean
    fetchNextPage: () => void
    /** False while the query is disabled. */
    hasNextPage: boolean
    refetch: () => void
    /** True when the active network has no Pera backend — this can never succeed here. */
    isUnavailableOnNetwork: boolean
    /**
     * On a Pera-backed network but with no device id yet (push registration
     * hasn't landed — denied permission, FCM failure, first-run POST not yet
     * succeeded). The query stays disabled, so the screen shows a terminal
     * "unavailable" message instead of an empty inbox it can't distinguish from.
     */
    isDeviceUnregistered: boolean
}

export const useNotificationsListQuery =
    (): UseNotificationsListQueryResult => {
        const deployment = useWalletDeployment()
        const deviceID = useDeploymentDeviceID(deployment)
        const isUnavailableOnNetwork =
            !useAnyEnabledChainHasCapability('notifications')
        const isEnabled = !!deviceID?.length && !isUnavailableOnNetwork

        const query = useInfiniteQuery({
            queryKey: getNotificationsListQueryKey(deployment, deviceID!),
            queryFn: async ({
                pageParam,
                client,
                queryKey,
            }): Promise<NotificationsPage> => {
                // A refetch calls this once per loaded page, so the pages it
                // skipped so far come with the param: a fetch that was overtaken
                // keeps running, and must not count against the newer one.
                // Paging on is a fetch of its own.
                const isPagingOn =
                    !!client.getQueryState(queryKey)?.fetchMeta?.fetchMore
                let { next, emptyReads } =
                    pageParam === '' ? { next: null, emptyReads: 0 } : pageParam
                if (isPagingOn) emptyReads = 0
                while (emptyReads < MAX_EMPTY_PAGES) {
                    const page = await fetchNotificationList(
                        deployment,
                        deviceID ?? '',
                        extractCursor(next) ?? '',
                    )
                    if (page.results.length > 0 || !extractCursor(page.next)) {
                        return { ...page, emptyReads }
                    }
                    next = page.next
                    emptyReads++
                }
                // The list goes on from where reading stopped.
                return { results: [], next, previous: null, emptyReads }
            },
            initialPageParam: '' as PageParam,
            getNextPageParam: ({ next, emptyReads = 0 }): Optional<PageParam> =>
                extractCursor(next) ? { next, emptyReads } : undefined,
            enabled: isEnabled,
            select: useCallback(
                (data: InfiniteData<NotificationsListResponse>) => {
                    return data.pages.flatMap((p: NotificationsListResponse) =>
                        p.results.map((r: NotificationResponse) =>
                            mapNotificationResponseToNotification(r),
                        ),
                    )
                },
                [],
            ),
        })

        const { isPaused, isError } = getQueryRenderState(query)

        // The observer's fetchNextPage()/refetch() ignore `enabled` and would
        // still fire the doomed Pera request on a non-backed network, or with
        // no device id (`/v2/devices//notifications/`, a 404). Both guards
        // MUST be referentially stable: NotificationsScreen refetches on
        // focus with `refetch` in its effect deps, so a per-render identity
        // re-runs the effect after every render the refetch itself causes — an
        // infinite request loop with the refresh spinner pinned.
        const { fetchNextPage: fetchNextQueryPage, refetch: refetchQuery } =
            query
        // A list shorter than the screen fires onEndReached right after the
        // focus refetch starts. Cancelling that refetch keeps the stale pages:
        // new rows, and text re-rendered in a newly picked language, never show.
        const fetchNextPage = useCallback(() => {
            if (!isEnabled) return
            void fetchNextQueryPage({ cancelRefetch: false })
        }, [isEnabled, fetchNextQueryPage])

        const refetch = useCallback(() => {
            if (!isEnabled) return
            void refetchQuery()
        }, [isEnabled, refetchQuery])

        return {
            data: query.data ?? [],
            // Disabled and paused queries never leave `status: 'pending'` in
            // React Query v5, so raw `query.isPending` stays true forever while
            // gated off (no device id) or offline. Only report loading when a
            // fetch can actually run, otherwise the empty view spins
            // indefinitely.
            isPending: isEnabled && !isPaused ? query.isPending : false,
            isPaused,
            isError,
            error: query.error ?? null,
            isDeviceUnregistered: !isUnavailableOnNetwork && !deviceID?.length,
            isFetchingNextPage: isUnavailableOnNetwork
                ? false
                : query.isFetchingNextPage,
            isRefetching: isUnavailableOnNetwork ? false : query.isRefetching,
            fetchNextPage,
            hasNextPage: isEnabled && query.hasNextPage,
            refetch,
            isUnavailableOnNetwork,
        }
    }
