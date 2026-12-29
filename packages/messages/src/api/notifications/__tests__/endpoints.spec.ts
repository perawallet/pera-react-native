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

import { describe, test, expect, vi, beforeEach, type Mock } from 'vitest'
import {
    fetchNotificationStatus,
    fetchNotificationList,
    fetchMessageStatus,
    updateLastSeenNotification,
} from '../endpoints'
import { PeraNetworkError, queryClient } from '@perawallet/wallet-core-shared'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    queryClient: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-app-integrity', () => ({
    buildIntegrityHeadersWhenReady: vi.fn(async () => ({
        'x-app-integrity-token': 'token',
    })),
}))

const DEVICE_ID = 'test-device-id'

describe('fetchNotificationStatus', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct params', async () => {
        const validResponse = { has_new_notification: true }
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        await fetchNotificationStatus('developer', DEVICE_ID)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            deployment: 'developer',
            method: 'GET',
            url: `/v1/devices/${DEVICE_ID}/notification-status/`,
            deviceSecret: 'ifReadable',
        })
    })

    test('returns parsed response on success', async () => {
        const validResponse = { has_new_notification: false }
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        const result = await fetchNotificationStatus('live', DEVICE_ID)
        expect(result).toEqual(validResponse)
    })

    test('throws when response data fails schema validation', async () => {
        const invalidData = { has_new_notification: 'not-a-boolean' }
        ;(queryClient as Mock).mockResolvedValue({ data: invalidData })

        await expect(
            fetchNotificationStatus('developer', DEVICE_ID),
        ).rejects.toThrow()
    })

    test('propagates errors from queryClient', async () => {
        ;(queryClient as Mock).mockRejectedValue(new Error('Network error'))

        await expect(
            fetchNotificationStatus('developer', DEVICE_ID),
        ).rejects.toThrow('Network error')
    })
})

describe('fetchNotificationList', () => {
    const validResponse = {
        results: [
            {
                id: '1',
                account_address: 'TESTADDR123',
                message: 'Message',
                url: 'perawallet://home',
                creation_datetime: '2025-01-01T00:00:00Z',
            },
        ],
        next: null,
        previous: null,
    }

    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls the integrity-guarded v4 endpoint', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        await fetchNotificationList('developer', DEVICE_ID)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            deployment: 'developer',
            method: 'GET',
            url: `/api/v4/devices/${DEVICE_ID}/notifications/`,
            deviceSecret: 'ifReadable',
            params: { cursor: undefined },
            headers: { 'x-app-integrity-token': 'token' },
            expectedErrorCodes: ['APP_INTEGRITY_TOKEN_REQUIRED'],
        })
    })

    test.each([
        [403, 'APP_INTEGRITY_TOKEN_REQUIRED'],
        [403, 'APP_INTEGRITY_TOKEN_INVALID'],
        [401, 'APP_INTEGRITY_TOKEN_INVALID'],
    ])(
        'asks the unguarded list with the same cursor when v4 answers %i %s',
        async (status, backendCode) => {
            ;(queryClient as Mock)
                .mockRejectedValueOnce(
                    new PeraNetworkError('client', { status, backendCode }),
                )
                .mockResolvedValueOnce({ data: validResponse })

            const result = await fetchNotificationList(
                'developer',
                DEVICE_ID,
                'cursor-abc',
            )

            expect(result).toEqual(validResponse)
            expect(queryClient).toHaveBeenLastCalledWith({
                backend: 'pera',
                deployment: 'developer',
                method: 'GET',
                url: `/v2/devices/${DEVICE_ID}/notifications/`,
                deviceSecret: 'ifReadable',
                params: { cursor: 'cursor-abc' },
            })
        },
    )

    test.each([
        ['a 500', new PeraNetworkError('server', { status: 500 })],
        ['a 404', new PeraNetworkError('client', { status: 404 })],
        [
            'a 403 with no integrity code',
            new PeraNetworkError('client', { status: 403 }),
        ],
    ])('rethrows %s without asking the unguarded list', async (_, error) => {
        ;(queryClient as Mock).mockRejectedValue(error)

        await expect(
            fetchNotificationList('developer', DEVICE_ID),
        ).rejects.toBe(error)
        expect(queryClient).toHaveBeenCalledOnce()
    })

    test('passes cursor when provided', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        await fetchNotificationList('developer', DEVICE_ID, 'cursor-abc')

        expect(queryClient).toHaveBeenCalledWith(
            expect.objectContaining({
                params: { cursor: 'cursor-abc' },
            }),
        )
    })

    test('returns parsed response on success', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        const result = await fetchNotificationList('developer', DEVICE_ID)
        expect(result).toEqual(validResponse)
    })

    test('throws when response data fails schema validation', async () => {
        const invalidData = { results: 'not-an-array' }
        ;(queryClient as Mock).mockResolvedValue({ data: invalidData })

        await expect(
            fetchNotificationList('developer', DEVICE_ID),
        ).rejects.toThrow()
    })

    test('keeps rekey-style notifications with null url, account_address and type', async () => {
        const rekeyRow = {
            id: 2,
            type: null,
            account_address: null,
            message: 'Your account was rekeyed',
            url: null,
            creation_datetime: '2025-01-02T00:00:00Z',
        }
        ;(queryClient as Mock).mockResolvedValue({
            data: { ...validResponse, results: [rekeyRow] },
        })

        const result = await fetchNotificationList('developer', DEVICE_ID)

        expect(result.results).toHaveLength(1)
        expect(result.results[0]).toEqual({ ...rekeyRow, id: '2' })
    })

    test('drops a malformed row but keeps the rest of the page', async () => {
        const malformedRow = { message: 'no id or datetime' }
        ;(queryClient as Mock).mockResolvedValue({
            data: {
                ...validResponse,
                results: [malformedRow, ...validResponse.results],
            },
        })

        const result = await fetchNotificationList('developer', DEVICE_ID)

        expect(result.results).toEqual(validResponse.results)
    })
})

describe('updateLastSeenNotification', () => {
    test('sends no device secret, which its route does not read', async () => {
        ;(queryClient as Mock).mockReset().mockResolvedValue({})

        await updateLastSeenNotification('developer', DEVICE_ID, 7)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            deployment: 'developer',
            method: 'PUT',
            url: `/v1/devices/${DEVICE_ID}/update-last-seen-notification/`,
            data: { last_seen_notification_id: 7 },
        })
    })
})

describe('fetchMessageStatus', () => {
    const validResponse = {
        hasUnreadItems: true,
        hasUnreadNotifications: true,
        hasUnreadInboxItems: false,
        unreadInboxCount: 0,
    }

    beforeEach(() => {
        vi.clearAllMocks()
    })

    test('calls queryClient with correct v3 endpoint', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        await fetchMessageStatus('developer', DEVICE_ID)

        expect(queryClient).toHaveBeenCalledWith({
            backend: 'pera',
            deployment: 'developer',
            method: 'GET',
            url: `/api/v3/devices/${DEVICE_ID}/message-status`,
            deviceSecret: 'ifReadable',
        })
    })

    test('returns parsed response on success', async () => {
        ;(queryClient as Mock).mockResolvedValue({ data: validResponse })

        const result = await fetchMessageStatus('live', DEVICE_ID)
        expect(result).toEqual(validResponse)
    })

    test('throws when response data fails schema validation', async () => {
        const invalidData = { hasUnreadItems: 'not-a-boolean' }
        ;(queryClient as Mock).mockResolvedValue({ data: invalidData })

        await expect(
            fetchMessageStatus('developer', DEVICE_ID),
        ).rejects.toThrow()
    })

    test('propagates errors from queryClient', async () => {
        ;(queryClient as Mock).mockRejectedValue(new Error('Network error'))

        await expect(
            fetchMessageStatus('developer', DEVICE_ID),
        ).rejects.toThrow('Network error')
    })
})
