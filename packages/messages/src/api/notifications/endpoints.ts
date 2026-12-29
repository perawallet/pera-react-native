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

import { z } from 'zod'
import { buildIntegrityHeadersWhenReady } from '@perawallet/wallet-core-app-integrity'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import {
    INTEGRITY_TOKEN_REQUIRED_CODE,
    isDeviceAttestationRefusedError,
    queryClient,
} from '@perawallet/wallet-core-shared'
import {
    notificationStatusResponseSchema,
    notificationResponseSchema,
    type NotificationStatusResponse,
    type NotificationResponse,
    type NotificationsListResponse,
    messageStatusResponseSchema,
    type MessageStatusResponse,
} from './schema'

const getNotificationStatusEndpoint = (deviceID: string) =>
    `/v1/devices/${deviceID}/notification-status/`

const getNotificationListEndpoint = (deviceID: string) =>
    `/api/v4/devices/${deviceID}/notifications/`

// Same rows and cursors as the v4 list, so one parser reads both.
const getV2NotificationListEndpoint = (deviceID: string) =>
    `/v2/devices/${deviceID}/notifications/`

// Pagination envelope parsed separately from the rows so a single malformed
// notification can be dropped instead of failing the whole page — parity with
// the native apps, which treat every row field as optional.
const notificationsListEnvelopeSchema = z.object({
    results: z.array(z.unknown()),
    next: z.string().nullable(),
    previous: z.string().nullable(),
})

export const parseNotificationsListResponse = (
    data: unknown,
): NotificationsListResponse => {
    const envelope = notificationsListEnvelopeSchema.parse(data)
    const results: NotificationResponse[] = []
    for (const item of envelope.results) {
        const parsed = notificationResponseSchema.safeParse(item)
        if (parsed.success) {
            results.push(parsed.data)
        }
    }
    return { results, next: envelope.next, previous: envelope.previous }
}

export const fetchNotificationStatus = async (
    deployment: WalletMode,
    deviceID: string,
): Promise<NotificationStatusResponse> => {
    const response = await queryClient<NotificationStatusResponse>({
        backend: 'pera',
        deployment,
        method: 'GET',
        url: getNotificationStatusEndpoint(deviceID),
        deviceSecret: 'ifReadable',
    })

    return notificationStatusResponseSchema.parse(response.data)
}

export const fetchNotificationList = async (
    deployment: WalletMode,
    deviceID: string,
    cursor?: string,
): Promise<NotificationsListResponse> => {
    const request = {
        backend: 'pera',
        deployment,
        method: 'GET',
        deviceSecret: 'ifReadable',
        params: { cursor },
    } as const

    try {
        const response = await queryClient<NotificationsListResponse>({
            ...request,
            url: getNotificationListEndpoint(deviceID),
            headers: await buildIntegrityHeadersWhenReady(),
            expectedErrorCodes: [INTEGRITY_TOKEN_REQUIRED_CODE],
        })
        return parseNotificationsListResponse(response.data)
    } catch (error) {
        if (!isDeviceAttestationRefusedError(error)) throw error
        const response = await queryClient<NotificationsListResponse>({
            ...request,
            url: getV2NotificationListEndpoint(deviceID),
        })
        return parseNotificationsListResponse(response.data)
    }
}

export const updateLastSeenNotification = async (
    deployment: WalletMode,
    deviceID: string,
    lastSeenNotificationId: number,
): Promise<void> => {
    await queryClient({
        backend: 'pera',
        deployment,
        method: 'PUT',
        url: `/v1/devices/${deviceID}/update-last-seen-notification/`,
        data: { last_seen_notification_id: lastSeenNotificationId },
    })
}

export const fetchMessageStatus = async (
    deployment: WalletMode,
    deviceID: string,
): Promise<MessageStatusResponse> => {
    const response = await queryClient<MessageStatusResponse>({
        backend: 'pera',
        deployment,
        method: 'GET',
        url: `/api/v3/devices/${deviceID}/message-status`,
        deviceSecret: 'ifReadable',
    })

    return messageStatusResponseSchema.parse(response.data)
}
