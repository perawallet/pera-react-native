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
import { onlineManager } from '@tanstack/react-query'
import { act, renderHook, waitFor } from '@testing-library/react'
import { createWrapper } from '@perawallet/wallet-extension-platform/test-utils'
import { useNotificationsListQuery } from '../useNotificationsListQuery'
import { fetchNotificationList } from '../../api/notifications'
import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import { useAnyEnabledChainHasCapability } from '@perawallet/wallet-core-chain-shared'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useAnyEnabledChainHasCapability: vi.fn(() => true),
    useWalletDeployment: () => 'live',
}))

vi.mock('../../api/notifications', () => ({
    fetchNotificationList: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-device', async importOriginal => {
    const actual =
        await importOriginal<typeof import('@perawallet/wallet-core-device')>()
    return {
        ...actual,
        useDeploymentDeviceID: vi.fn().mockReturnValue('test-device-id'),
    }
})

beforeEach(() => {
    vi.mocked(useAnyEnabledChainHasCapability).mockReturnValue(true)
})

describe('useNotificationsListQuery', () => {
    it('reports hasNextPage while the last page carries a next cursor', async () => {
        vi.mocked(fetchNotificationList).mockResolvedValue({
            count: 0,
            next: 'https://api.example.com/notifications/?cursor=abc',
            previous: null,
            results: [],
        })

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.hasNextPage).toBe(true)
    })

    it('reports no next page on the last page', async () => {
        vi.mocked(fetchNotificationList).mockResolvedValue({
            count: 0,
            next: null,
            previous: null,
            results: [],
        })

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(result.current.hasNextPage).toBe(false)
    })

    it('reports no next page while the query is disabled', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValueOnce(null)

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        expect(result.current.hasNextPage).toBe(false)
    })

    it('should fetch notifications list and map response', async () => {
        const mockDate = new Date('2023-01-01T00:00:00Z')
        const mockResponse = {
            count: 1,
            next: null,
            previous: null,
            results: [
                {
                    id: '1',
                    account_address: 'TESTADDR123',
                    message: 'Test Message',
                    url: 'perawallet://account-detail?address=TESTADDR123',
                    creation_datetime: mockDate.toISOString(),
                    icon: {
                        logo: 'https://example.com/icon.png',
                        shape: 'circle' as const,
                    },
                },
            ],
        }
        vi.mocked(fetchNotificationList).mockResolvedValue(mockResponse)

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => {
            expect(result.current.isPending).toBe(false)
        })

        expect(fetchNotificationList).toHaveBeenCalledWith(
            'live',
            'test-device-id',
            '',
        )

        expect(result.current.data).toEqual([
            {
                id: '1',
                accountAddress: 'TESTADDR123',
                message: 'Test Message',
                messageTemplate: 'Test Message',
                messageArguments: {},
                url: 'perawallet://account-detail?address=TESTADDR123',
                createdAt: mockDate,
                icon: {
                    logo: 'https://example.com/icon.png',
                    shape: 'circle',
                },
            },
        ])
    })

    it('preserves null wire fields so the UI can handle absence explicitly', async () => {
        const mockResponse = {
            count: 1,
            next: null,
            previous: null,
            results: [
                {
                    id: '5',
                    type: null,
                    account_address: null,
                    message: null,
                    arguments: null,
                    url: null,
                    creation_datetime: '2023-01-01T00:00:00Z',
                    is_unread: null,
                },
            ],
        }
        vi.mocked(fetchNotificationList).mockResolvedValue(mockResponse)

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data).toEqual([
            {
                id: '5',
                type: null,
                accountAddress: null,
                message: null,
                messageTemplate: null,
                messageArguments: {},
                url: null,
                createdAt: new Date('2023-01-01T00:00:00Z'),
                isUnread: null,
                icon: null,
            },
        ])
    })

    it('fills the template with the argument texts and keeps both', async () => {
        const args = {
            amount: { text: '1' },
            sender: {
                text: '0x7099…79c8',
                address: '0x70997970c51812dc3a010c7d01b50e0d17dc79c8',
            },
        }
        vi.mocked(fetchNotificationList).mockResolvedValue({
            next: null,
            previous: null,
            results: [
                {
                    id: '6',
                    type: 'evm-transfer-received',
                    message: '{{amount}} ETH received from {{sender}}',
                    arguments: args,
                    creation_datetime: '2023-01-01T00:00:00Z',
                },
            ],
        })

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data[0]).toMatchObject({
            message: '1 ETH received from 0x7099…79c8',
            messageTemplate: '{{amount}} ETH received from {{sender}}',
            messageArguments: args,
        })
    })

    it('maps a response with no icon to icon: null', async () => {
        const mockResponse = {
            count: 1,
            next: null,
            previous: null,
            results: [
                {
                    id: '2',
                    account_address: 'ADDR2',
                    message: 'No icon',
                    url: 'perawallet://',
                    creation_datetime: new Date().toISOString(),
                },
            ],
        }
        vi.mocked(fetchNotificationList).mockResolvedValue(mockResponse)

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))

        expect(result.current.data?.[0].icon).toBeNull()
    })

    it('reports a terminal, non-loading unregistered state when deviceID is null', () => {
        vi.mocked(useDeploymentDeviceID).mockReturnValueOnce(null)
        vi.mocked(fetchNotificationList).mockClear()

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        // A disabled query keeps `status: 'pending'` in React Query v5, so
        // surfacing `query.isPending` here would spin the empty view forever.
        expect(result.current.isPending).toBe(false)
        expect(result.current.isDeviceUnregistered).toBe(true)
        expect(fetchNotificationList).not.toHaveBeenCalled()
    })

    it('no-ops refetch and fetchNextPage while the device has no id', async () => {
        // The focus refetch bypasses `enabled`; without this guard it requested
        // /v2/devices//notifications/ and got a 404 (Sentry PERA-EXTENSION-E).
        vi.mocked(useDeploymentDeviceID).mockReturnValue(null)
        vi.mocked(fetchNotificationList).mockClear()
        try {
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await result.current.refetch()
            await result.current.fetchNextPage()

            expect(fetchNotificationList).not.toHaveBeenCalled()
        } finally {
            vi.mocked(useDeploymentDeviceID).mockReturnValue('test-device-id')
        }
    })

    it('passes only the cursor query param (not the full next URL) when fetching the next page', async () => {
        const nextCursor = 'cD0xMjM0NTY3'
        vi.mocked(fetchNotificationList).mockResolvedValueOnce({
            count: 1,
            next: `https://mobile-api.perawallet.app/v2/devices/test-device-id/notifications/?cursor=${nextCursor}&page_size=20`,
            previous: null,
            results: [],
        })

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))

        vi.mocked(fetchNotificationList).mockResolvedValueOnce({
            count: 0,
            next: null,
            previous: null,
            results: [],
        })

        await result.current.fetchNextPage()

        expect(fetchNotificationList).toHaveBeenLastCalledWith(
            'live',
            'test-device-id',
            nextCursor,
        )
    })

    it('returns referentially stable refetch and fetchNextPage across renders', async () => {
        vi.mocked(fetchNotificationList).mockResolvedValue({
            count: 0,
            next: null,
            previous: null,
            results: [],
        })

        const { result, rerender } = renderHook(
            () => useNotificationsListQuery(),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.isPending).toBe(false))
        const { refetch, fetchNextPage } = result.current

        rerender()

        // NotificationsScreen refetches on focus with `refetch` in the effect
        // deps: a per-render identity re-runs the effect after every render
        // the refetch itself causes — an infinite request loop (~1/s) with the
        // refresh spinner pinned.
        expect(result.current.refetch).toBe(refetch)
        expect(result.current.fetchNextPage).toBe(fetchNextPage)
    })

    it('keeps a refetch result when the list reaches its end on the last page mid-refetch', async () => {
        const page = (message: string) => ({
            next: null,
            previous: null,
            results: [
                {
                    id: '1',
                    message,
                    creation_datetime: '2026-11-09T12:00:00Z',
                },
            ],
        })
        vi.mocked(fetchNotificationList).mockResolvedValueOnce(page('English'))

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })
        await waitFor(() => expect(result.current.data).toHaveLength(1))

        let resolveRefetch: (value: ReturnType<typeof page>) => void = () => {}
        vi.mocked(fetchNotificationList).mockReturnValueOnce(
            new Promise(resolve => {
                resolveRefetch = resolve
            }),
        )

        // A short list fires onEndReached as soon as the refreshed screen lays out.
        result.current.refetch()
        result.current.fetchNextPage()
        resolveRefetch(page('Deutsch'))

        await waitFor(() =>
            expect(result.current.data[0]?.message).toBe('Deutsch'),
        )
    })

    it('treats a next URL with an empty cursor as the last page instead of refetching page one forever', async () => {
        vi.mocked(fetchNotificationList).mockClear()
        // Staging returns `next` with `?cursor=` (empty) on the last page;
        // an empty-string page param must read as "no next page", or the
        // list loops the same request once per onEndReached tick.
        vi.mocked(fetchNotificationList).mockResolvedValue({
            count: 0,
            next: 'https://mobile-api.perawallet.app/v2/devices/test-device-id/notifications/?cursor=',
            previous: null,
            results: [],
        })

        const { result } = renderHook(() => useNotificationsListQuery(), {
            wrapper: createWrapper(),
        })

        await waitFor(() => expect(result.current.isPending).toBe(false))
        expect(fetchNotificationList).toHaveBeenCalledTimes(1)

        await result.current.fetchNextPage()

        expect(fetchNotificationList).toHaveBeenCalledTimes(1)
    })

    describe('pages the server emptied', () => {
        const nextOf = (cursor: string) =>
            `https://api.example.com/notifications/?cursor=${cursor}`
        // Page n is asked for with cursor `n`, the first with none.
        const servePages = (rowsPerPage: number[]) =>
            vi
                .mocked(fetchNotificationList)
                .mockImplementation(async (_deployment, _deviceID, cursor) => {
                    const index = Number(cursor || 0)
                    return {
                        next:
                            index + 1 < rowsPerPage.length
                                ? nextOf(`${index + 1}`)
                                : null,
                        previous: null,
                        results: Array.from(
                            { length: rowsPerPage[index] },
                            (_, row) => ({
                                id: `${index}-${row}`,
                                creation_datetime: '2026-11-09T12:00:00Z',
                            }),
                        ),
                    }
                })
        const idsOf = (rows: { id: string }[]) => rows.map(({ id }) => id)
        const emptyPages = (count: number) => Array<number>(count).fill(0)

        beforeEach(() => {
            vi.mocked(fetchNotificationList).mockReset()
        })

        it('goes past an empty first page', async () => {
            servePages([0, 1])
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await waitFor(() => expect(result.current.isPending).toBe(false))

            expect(idsOf(result.current.data)).toEqual(['1-0'])
            expect(result.current.hasNextPage).toBe(false)
        })

        it('goes past an empty page in the middle', async () => {
            servePages([1, 0, 1, 1])
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })
            await waitFor(() => expect(result.current.data).toHaveLength(1))

            result.current.fetchNextPage()

            await waitFor(() =>
                expect(idsOf(result.current.data)).toEqual(['0-0', '2-0']),
            )
            expect(fetchNotificationList).toHaveBeenCalledTimes(3)
            expect(result.current.hasNextPage).toBe(true)
        })

        it('stops after 10 empty pages and goes on from there when asked again', async () => {
            servePages([...emptyPages(12), 1])
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await waitFor(() => expect(result.current.isPending).toBe(false))
            expect(fetchNotificationList).toHaveBeenCalledTimes(10)
            expect(result.current.data).toEqual([])
            expect(result.current.hasNextPage).toBe(true)

            result.current.fetchNextPage()

            await waitFor(() =>
                expect(idsOf(result.current.data)).toEqual(['12-0']),
            )
            expect(fetchNotificationList).toHaveBeenCalledTimes(13)
        })

        it('reads at most 10 empty pages in a refetch of several loaded pages', async () => {
            servePages([1, 1, 1, 1])
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })
            for (const loaded of [1, 2, 3]) {
                await waitFor(() =>
                    expect(result.current.data).toHaveLength(loaded),
                )
                if (loaded < 3) result.current.fetchNextPage()
            }

            servePages([1, ...emptyPages(25), 1])
            vi.mocked(fetchNotificationList).mockClear()
            result.current.refetch()

            await waitFor(() => expect(result.current.data).toHaveLength(1))
            expect(fetchNotificationList).toHaveBeenCalledTimes(11)
            expect(result.current.hasNextPage).toBe(true)

            result.current.fetchNextPage()
            await waitFor(() =>
                expect(fetchNotificationList).toHaveBeenCalledTimes(21),
            )
            expect(fetchNotificationList).toHaveBeenNthCalledWith(
                12,
                'live',
                'test-device-id',
                '11',
            )
        })

        describe('when one fetch overtakes another', () => {
            const tick = () =>
                act(async () => {
                    await new Promise(resolve => setTimeout(resolve, 5))
                })
            const renderLoaded = async (rows: number) => {
                const { result } = renderHook(
                    () => useNotificationsListQuery(),
                    { wrapper: createWrapper() },
                )
                for (let loaded = 1; loaded <= rows; loaded++) {
                    await waitFor(() =>
                        expect(result.current.data).toHaveLength(loaded),
                    )
                    if (loaded < rows) {
                        act(() => result.current.fetchNextPage())
                    }
                }
                return result
            }
            // Holds each request from here on; a first page has cursor ''.
            const holdRequests = () => {
                const serve = vi
                    .mocked(fetchNotificationList)
                    .getMockImplementation()!
                let held: { cursor?: string; release: () => void }[] = []
                vi.mocked(fetchNotificationList).mockImplementation(
                    async (...asked) => {
                        await new Promise<void>(release => {
                            held.push({ cursor: asked[2], release })
                        })
                        return serve(...asked)
                    },
                )
                const release = async (
                    matches: (cursor?: string) => boolean,
                ) => {
                    const ready = held.filter(({ cursor }) => matches(cursor))
                    held = held.filter(({ cursor }) => !matches(cursor))
                    ready.forEach(request => request.release())
                    await tick()
                    return ready.length > 0
                }
                return {
                    releaseOne: () => release(() => true),
                    releaseAllPastFirstPages: async () => {
                        while (await release(cursor => cursor !== '')) continue
                    },
                    releaseAll: async () => {
                        while (await release(() => true)) continue
                    },
                }
            }

            it('keeps every loaded row when a refetch overtakes paging on', async () => {
                servePages([1, 1, 1, ...emptyPages(25), 1])
                const result = await renderLoaded(3)
                const requests = holdRequests()

                act(() => result.current.fetchNextPage())
                await requests.releaseOne()
                await requests.releaseOne()
                act(() => result.current.refetch())
                await requests.releaseAllPastFirstPages()
                await requests.releaseAll()

                expect(idsOf(result.current.data)).toEqual([
                    '0-0',
                    '1-0',
                    '2-0',
                ])
                vi.mocked(fetchNotificationList).mockClear()
                act(() => result.current.fetchNextPage())
                expect(fetchNotificationList).toHaveBeenCalledWith(
                    'live',
                    'test-device-id',
                    '3',
                )
            })

            it('skips no row when a refetch overtakes a refetch', async () => {
                servePages([
                    1,
                    ...emptyPages(4),
                    1,
                    1,
                    1,
                    ...emptyPages(8),
                    1,
                    1,
                ])
                const rows = ['0-0', '5-0', '6-0', '7-0', '16-0', '17-0']
                const result = await renderLoaded(rows.length)
                const requests = holdRequests()

                act(() => result.current.refetch())
                await requests.releaseOne()
                await requests.releaseOne()
                act(() => result.current.refetch())
                await requests.releaseAllPastFirstPages()
                await requests.releaseAll()

                // The 10 empty pages one fetch may read end inside the second
                // gap, so the last rows are read by paging on.
                expect(idsOf(result.current.data)).toEqual(rows.slice(0, 4))
                for (const loaded of [5, 6]) {
                    act(() => result.current.fetchNextPage())
                    await requests.releaseAll()
                    expect(idsOf(result.current.data)).toEqual(
                        rows.slice(0, loaded),
                    )
                }
                expect(result.current.hasNextPage).toBe(false)
            })
        })

        it('refetches loaded pages with one request each when none is empty', async () => {
            servePages([1, 1, 1])
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })
            await waitFor(() => expect(result.current.data).toHaveLength(1))
            result.current.fetchNextPage()
            await waitFor(() => expect(result.current.data).toHaveLength(2))
            vi.mocked(fetchNotificationList).mockClear()

            result.current.refetch()

            await waitFor(() => expect(result.current.isRefetching).toBe(false))
            expect(
                vi
                    .mocked(fetchNotificationList)
                    .mock.calls.map(([, , cursor]) => cursor),
            ).toEqual(['', '1'])
        })
    })

    describe('offline and error states', () => {
        beforeEach(() => {
            vi.mocked(fetchNotificationList).mockClear()
        })

        afterEach(() => {
            onlineManager.setOnline(true)
        })

        it('reports isPaused — not isPending — when offline pauses an uncached query', async () => {
            onlineManager.setOnline(false)

            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await waitFor(() => expect(result.current.isPaused).toBe(true))
            // A paused query keeps `status: 'pending'`; surfacing that as
            // isPending would spin the empty view for as long as the device
            // (or Android's connectivity validation) reports no internet.
            expect(result.current.isPending).toBe(false)
            expect(fetchNotificationList).not.toHaveBeenCalled()
        })

        it('reports isError when the fetch fails', async () => {
            const failure = new Error('boom')
            vi.mocked(fetchNotificationList).mockRejectedValueOnce(failure)

            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await waitFor(() => expect(result.current.isError).toBe(true))
            expect(result.current.error).toBe(failure)
            expect(result.current.isPending).toBe(false)
            expect(result.current.isPaused).toBe(false)
        })
    })

    describe('when no enabled chain has notifications', () => {
        beforeEach(() => {
            vi.mocked(fetchNotificationList).mockClear()
            vi.mocked(useAnyEnabledChainHasCapability).mockReturnValue(false)
        })

        it('disables the query, flags isUnavailableOnNetwork and returns []', () => {
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            expect(result.current.isUnavailableOnNetwork).toBe(true)
            expect(useAnyEnabledChainHasCapability).toHaveBeenCalledWith(
                'notifications',
            )
            // Network unavailability outranks the missing-device state:
            // this can never succeed, so it must not read as "unregistered".
            expect(result.current.isDeviceUnregistered).toBe(false)
            expect(result.current.isPending).toBe(false)
            expect(result.current.data).toEqual([])
            expect(fetchNotificationList).not.toHaveBeenCalled()
        })

        it('no-ops fetchNextPage', async () => {
            const { result } = renderHook(() => useNotificationsListQuery(), {
                wrapper: createWrapper(),
            })

            await result.current.fetchNextPage()

            expect(fetchNotificationList).not.toHaveBeenCalled()
        })
    })
})
