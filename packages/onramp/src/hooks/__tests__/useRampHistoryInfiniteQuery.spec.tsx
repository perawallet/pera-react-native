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

// @vitest-environment jsdom
import {
    afterAll,
    afterEach,
    beforeAll,
    beforeEach,
    describe,
    expect,
    test,
    vi,
} from 'vitest'
import { renderHook, waitFor, act } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { http, HttpResponse } from 'msw'
import { setupServer } from 'msw/node'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import React from 'react'

import { mockRampHistory } from '../../test-handlers'
import {
    ACCOUNT,
    SCOPE,
    historyItem,
    registerRouterChain,
} from '../../__tests__/routerFixtures'
import {
    useRampHistoryInfiniteQuery,
    getRampHistoryRefetchIntervalMs,
} from '../useRampHistoryInfiniteQuery'

const { orderStatusRead } = vi.hoisted(() => ({ orderStatusRead: vi.fn() }))

vi.mock('../../analytics', () => ({ fundFunnel: { orderStatusRead } }))

const server = setupServer()

beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
beforeEach(() => registerRouterChain())
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const firstPage = {
    next: 'https://api.example/api/v4/swap/history/?cursor=c2',
    previous: null,
    results: [historyItem({ order_id: '1' })],
}

const secondPage = {
    next: null,
    previous: null,
    results: [historyItem({ order_id: '2' })],
}

function createWrapper() {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    return ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )
}

describe('onramp/useRampHistoryInfiniteQuery', () => {
    test('paginates across two pages and flips hasNextPage', async () => {
        server.use(mockRampHistory({ response: firstPage }))

        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: 'device-1',
                    accountAddress: ACCOUNT,
                }),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        expect(result.current.items).toHaveLength(1)
        expect(result.current.items[0].id).toBe('1')
        expect(result.current.hasNextPage).toBe(true)
        expect(orderStatusRead).toHaveBeenLastCalledWith(
            '1',
            result.current.items[0].status,
        )

        server.use(mockRampHistory({ response: secondPage }))

        await act(async () => {
            result.current.fetchNextPage()
        })

        await waitFor(() => expect(result.current.items).toHaveLength(2))

        expect(result.current.items[1].id).toBe('2')
        expect(result.current.hasNextPage).toBe(false)
    })

    test('flags an account the device does not hold', async () => {
        server.use(
            http.get('*/history/', () =>
                HttpResponse.json(
                    {
                        error: 'Not an account of this device',
                        code: 'account_not_on_device',
                    },
                    { status: 422 },
                ),
            ),
        )

        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: 'device-1',
                    accountAddress: ACCOUNT,
                }),
            { wrapper: createWrapper() },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))
        expect(result.current.isAccountNotOnDevice).toBe(true)
    })

    test('returns the same refetch and fetchNextPage across renders', async () => {
        server.use(mockRampHistory({ response: secondPage }))
        const { result, rerender } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: { ...SCOPE },
                    deviceId: 'device-1',
                    accountAddress: ACCOUNT,
                }),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.items).toHaveLength(1))
        const { refetch, fetchNextPage } = result.current

        rerender()

        expect(result.current.refetch).toBe(refetch)
        expect(result.current.fetchNextPage).toBe(fetchNextPage)
    })

    describe('with a loaded page that holds no purchase and a failed read', () => {
        // Serves the empty page once, then 422s, held while `gate` is set.
        const renderFailed = async () => {
            let requests = 0
            let gate: Promise<void> | undefined
            server.use(
                http.get('*/history/', async () => {
                    requests++
                    if (requests === 1) {
                        return HttpResponse.json({ ...secondPage, results: [] })
                    }
                    await gate
                    return HttpResponse.json({ error: 'No' }, { status: 422 })
                }),
            )
            const seen: { isLoading: boolean; isError: boolean }[] = []
            const client = new QueryClient({
                defaultOptions: { queries: { retry: false } },
            })
            const { result } = renderHook(
                () => {
                    const history = useRampHistoryInfiniteQuery({
                        scope: SCOPE,
                        deviceId: 'device-1',
                        accountAddress: ACCOUNT,
                        isActive: false,
                    })
                    seen.push({
                        isLoading: history.isLoading,
                        isError: history.isError,
                    })
                    return history
                },
                {
                    wrapper: ({ children }: { children: React.ReactNode }) =>
                        React.createElement(
                            QueryClientProvider,
                            { client },
                            children,
                        ),
                },
            )
            await waitFor(() => expect(result.current.isLoading).toBe(false))
            act(() => result.current.refetch())
            await waitFor(() => expect(result.current.isError).toBe(true))
            return {
                client,
                result,
                seen,
                holdNext: () => {
                    let release: () => void = () => {}
                    gate = new Promise(resolve => {
                        release = resolve
                    })
                    return () => release()
                },
            }
        }

        test('reports loading while a retry runs, then the error again', async () => {
            const { result, holdNext } = await renderFailed()
            const release = holdNext()

            act(() => result.current.refetch())

            await waitFor(() => expect(result.current.isLoading).toBe(true))
            expect(result.current.isError).toBe(false)
            release()
            await waitFor(() => expect(result.current.isError).toBe(true))
            expect(result.current.isLoading).toBe(false)
        })

        test('keeps the error while the list is read again on its own, as the poll does', async () => {
            const { client, result, seen, holdNext } = await renderFailed()
            const release = holdNext()
            seen.length = 0

            act(() => void client.refetchQueries())
            await waitFor(() => expect(client.isFetching()).toBe(1))
            release()
            await waitFor(() => expect(client.isFetching()).toBe(0))

            expect(result.current.isError).toBe(true)
            expect(
                seen.every(({ isLoading, isError }) => !isLoading && isError),
            ).toBe(true)
        })
    })

    describe('when the router refuses a cursor', () => {
        const serve = (isRefused: (cursor: string) => boolean) => {
            const asked: (string | null)[] = []
            server.use(
                http.get('*/history/', ({ request }) => {
                    const cursor = new URL(request.url).searchParams.get(
                        'cursor',
                    )
                    asked.push(cursor)
                    if (cursor === null) return HttpResponse.json(firstPage)
                    return isRefused(cursor)
                        ? HttpResponse.json(
                              {
                                  error: 'Invalid cursor',
                                  code: 'invalid_cursor',
                              },
                              { status: 422 },
                          )
                        : HttpResponse.json(secondPage)
                }),
            )
            return asked
        }
        const renderHistory = (onError: (isError: boolean) => void) =>
            renderHook(
                () => {
                    const history = useRampHistoryInfiniteQuery({
                        scope: SCOPE,
                        deviceId: 'device-1',
                        accountAddress: ACCOUNT,
                        isActive: false,
                    })
                    onError(history.isError)
                    return history
                },
                { wrapper: createWrapper() },
            )

        test('reads the list again from the start without raising an error', async () => {
            const seenErrors: boolean[] = []
            let refusals = 1
            const asked = serve(() => refusals-- > 0)

            const { result } = renderHistory(isError =>
                seenErrors.push(isError),
            )
            await waitFor(() => expect(result.current.hasNextPage).toBe(true))
            act(() => result.current.fetchNextPage())
            await waitFor(() => expect(asked).toEqual([null, 'c2', null]))
            expect(result.current.items).toHaveLength(1)

            await waitFor(() => {
                act(() => result.current.fetchNextPage())
                expect(result.current.items).toHaveLength(2)
            })
            expect(asked).toEqual([null, 'c2', null, 'c2'])
            expect(seenErrors).not.toContain(true)
        })

        test('raises the error for a second refusal in a row', async () => {
            const asked = serve(() => true)

            const { result } = renderHistory(() => {})
            await waitFor(() => expect(result.current.hasNextPage).toBe(true))
            act(() => result.current.fetchNextPage())
            await waitFor(() => expect(asked).toEqual([null, 'c2', null]))

            await waitFor(() => {
                if (!result.current.isError) {
                    act(() => result.current.fetchNextPage())
                }
                expect(result.current.isError).toBe(true)
            })
            expect(asked).toEqual([null, 'c2', null, 'c2'])
            expect(result.current.items).toHaveLength(1)
        })
    })

    test('keeps the error on a retry made offline instead of reading as empty', async () => {
        server.use(
            http.get('*/history/', () =>
                HttpResponse.json({ error: 'No' }, { status: 422 }),
            ),
        )
        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: 'device-1',
                    accountAddress: ACCOUNT,
                    isActive: false,
                }),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.isError).toBe(true))
        onlineManager.setOnline(false)
        try {
            await act(async () => result.current.refetch())

            expect(result.current.isError).toBe(true)
        } finally {
            onlineManager.setOnline(true)
        }
    })

    test('keeps the loaded rows when a refetch finds the router unavailable', async () => {
        server.use(mockRampHistory({ response: secondPage }))
        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: 'device-1',
                    accountAddress: ACCOUNT,
                }),
            { wrapper: createWrapper() },
        )
        await waitFor(() => expect(result.current.items).toHaveLength(1))

        server.use(
            http.get('*/history/', () =>
                HttpResponse.json(
                    { error: 'Down', code: 'temporarily_unavailable' },
                    { status: 503 },
                ),
            ),
        )
        act(() => result.current.refetch())

        await waitFor(() => expect(result.current.isError).toBe(true), {
            timeout: 10_000,
        })
        expect(result.current.items).toHaveLength(1)
    }, 15_000)

    test('sends nothing on a refetch while no device id is registered', async () => {
        let requests = 0
        server.use(
            http.get('*/history/', () => {
                requests++
                return HttpResponse.json(secondPage)
            }),
        )
        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: '',
                    accountAddress: ACCOUNT,
                }),
            { wrapper: createWrapper() },
        )

        await act(async () => result.current.refetch())

        expect(requests).toBe(0)
        expect(result.current.isError).toBe(false)
    })

    test('is disabled without deviceId or accountAddress', async () => {
        const { result } = renderHook(
            () =>
                useRampHistoryInfiniteQuery({
                    scope: SCOPE,
                    deviceId: '',
                    accountAddress: '',
                }),
            { wrapper: createWrapper() },
        )

        expect(result.current.items).toEqual([])
        expect(result.current.isLoading).toBe(false)
    })
})

describe('getRampHistoryRefetchIntervalMs', () => {
    test('backs off to 60s on a 404 PeraNetworkError (post-migration shape)', () => {
        const notFound = new PeraNetworkError('client', { status: 404 })
        expect(getRampHistoryRefetchIntervalMs(notFound, true)).toBe(60_000)
    })

    test('backs off to 60s while the device does not hold the account', () => {
        const notOnDevice = new PeraNetworkError('client', {
            status: 422,
            backendCode: 'account_not_on_device',
        })
        expect(getRampHistoryRefetchIntervalMs(notOnDevice, true)).toBe(60_000)
    })

    test('polls at 10s for a non-404 error while active', () => {
        const serverError = new PeraNetworkError('server', { status: 500 })
        expect(getRampHistoryRefetchIntervalMs(serverError, true)).toBe(10_000)
    })

    test('polls at 10s when there is no error', () => {
        expect(getRampHistoryRefetchIntervalMs(null, true)).toBe(10_000)
    })

    test('stops polling when inactive regardless of error', () => {
        const notFound = new PeraNetworkError('client', { status: 404 })
        expect(getRampHistoryRefetchIntervalMs(notFound, false)).toBe(false)
    })
})
