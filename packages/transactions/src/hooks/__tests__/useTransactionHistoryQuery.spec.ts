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
    describe,
    test,
    expect,
    vi,
    beforeEach,
    afterEach,
    type Mock,
} from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
    QueryClient,
    QueryClientProvider,
    onlineManager,
} from '@tanstack/react-query'
import React from 'react'

import { useTransactionHistoryQuery } from '../useTransactionHistoryQuery'
import * as endpoints from '../../history-adapter'

vi.mock('../../history-adapter', () => ({
    fetchTransactionHistory: vi.fn(),
    fetchMoreTransactions: vi.fn(),
}))

// The real module reaches the accounts package, which needs a platform provider.
vi.mock('../../pending-history', () => ({ MAX_PENDING_HISTORY_ROWS: 50 }))
vi.mock('../historyReadRetry', async importOriginal => ({
    ...(await importOriginal<typeof import('../historyReadRetry')>()),
    historyReadRetryDelay: () => 0,
}))

const mockGetTransactionHistory = vi.hoisted(() => vi.fn())
const mockPersistTransactions = vi.hoisted(() => vi.fn())
vi.mock('../../db', () => ({
    getTransactionHistory: mockGetTransactionHistory,
}))
vi.mock('../useTransactionHistoryDb', () => ({
    persistTransactionsToDb: mockPersistTransactions,
}))

const mockGetOpenSubmissionAttempts = vi.hoisted(() =>
    vi.fn().mockResolvedValue([]),
)
vi.mock('@perawallet/wallet-core-signing', () => ({
    getOpenSubmissionAttempts: (...args: unknown[]) =>
        mockGetOpenSubmissionAttempts(...args),
}))

describe('useTransactionHistoryQuery', () => {
    let queryClient: QueryClient
    let wrapper: React.FC<{ children: React.ReactNode }>

    const mockAddress =
        'TESTADDRESS123456789012345678901234567890123456789012345678'

    const mockTransaction = {
        id: 'TX123',
        txType: 'pay',
        sender: mockAddress,
        receiver: 'RECEIVER123',
        confirmedRound: 12345,
        roundTime: 1704067200,
        chainData: null,
        interpretedMeaning: {
            title: 'Sent ALGO',
            description: 'Sent 1 ALGO to RECEIVER123',
        },
        fee: '1000',
        amount: '1000000',
        asset: null,
    }

    beforeEach(() => {
        vi.clearAllMocks()
        queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                    retryDelay: 0,
                },
            },
        })
        wrapper = ({ children }: { children: React.ReactNode }) =>
            React.createElement(
                QueryClientProvider,
                { client: queryClient },
                children,
            )

        // Default: DB returns transactions
        mockGetTransactionHistory.mockResolvedValue([mockTransaction])
        mockPersistTransactions.mockResolvedValue(undefined)
    })

    afterEach(() => {
        // onlineManager is a global singleton — restore connectivity so an
        // offline test can't leak into the next one.
        onlineManager.setOnline(true)
    })

    test('reads transaction history from database on first page', async () => {
        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        expect(result.current.transactions).toEqual([mockTransaction])
        expect(mockGetTransactionHistory).toHaveBeenCalledWith(
            expect.objectContaining({
                accountAddress: mockAddress,
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
            }),
        )
        // Should NOT call API for first page
        expect(endpoints.fetchTransactionHistory).not.toHaveBeenCalled()
    })

    test('serves the first DB page while offline', async () => {
        // SQLite is the source of truth for the first page. It must load even
        // when onlineManager reports offline, instead of pausing its queryFn
        // (TanStack's default networkMode: 'online'), which would leave the
        // history screen stuck on skeletons though the rows exist in pera.db.
        onlineManager.setOnline(false)
        mockGetTransactionHistory.mockResolvedValue([mockTransaction])

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.transactions).toEqual([mockTransaction]),
        )
        expect(result.current.isError).toBe(false)
    })

    test('stops paginating without erroring when load-more runs offline', async () => {
        // With networkMode: 'always' the queryFn runs offline, so a load-more
        // that would hit the network must be guarded: the DB-backed first page
        // stays rendered, the query does not flip to `isError`, and pagination
        // halts (no terminal error, no phantom API call) until connectivity
        // returns.
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)
        ;(endpoints.fetchTransactionHistory as Mock).mockRejectedValue(
            new Error('network unreachable'),
        )

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.transactions).toHaveLength(25),
        )
        expect(result.current.hasNextPage).toBe(true)

        // Drop offline, then attempt to load more.
        onlineManager.setOnline(false)
        result.current.fetchNextPage()

        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        // No network attempt, no error, DB rows intact, pagination halted.
        expect(endpoints.fetchTransactionHistory).not.toHaveBeenCalled()
        expect(result.current.isError).toBe(false)
        expect(result.current.transactions).toHaveLength(25)
        expect(result.current.hasNextPage).toBe(false)
    })

    test('applies afterTime/beforeTime filters to the first DB page', async () => {
        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                    afterTime: '2024-01-01',
                    beforeTime: '2024-01-31',
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        expect(mockGetTransactionHistory).toHaveBeenCalledWith(
            expect.objectContaining({
                afterTime: '2024-01-01',
                beforeTime: '2024-01-31',
            }),
        )
    })

    test('provides loading state initially', () => {
        mockGetTransactionHistory.mockImplementation(
            () => new Promise(() => {}),
        )

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        expect(result.current.isLoading).toBe(true)
    })

    test('handles DB errors', async () => {
        const mockError = new Error('Database error')
        mockGetTransactionHistory.mockRejectedValue(mockError)

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isError).toBe(true))

        expect(result.current.error).toBe(mockError)
        expect(mockGetTransactionHistory).toHaveBeenCalledTimes(2)
    })

    test('reads again once before reporting a failed read', async () => {
        mockGetTransactionHistory
            .mockRejectedValueOnce(new Error('not ready yet'))
            .mockResolvedValue([mockTransaction])

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.transactions).toEqual([mockTransaction]),
        )

        expect(result.current.isError).toBe(false)
        expect(mockGetTransactionHistory).toHaveBeenCalledTimes(2)
    })

    test('does not fetch when isEnabled is false', () => {
        renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                    isEnabled: false,
                }),
            { wrapper },
        )

        expect(mockGetTransactionHistory).not.toHaveBeenCalled()
        expect(endpoints.fetchTransactionHistory).not.toHaveBeenCalled()
    })

    test('reaches for the API when the DB is empty, then settles empty', async () => {
        // An empty SQLite read means the initial sync hasn't written this
        // account yet, not that the account has no history — and an empty list
        // never fires onEndReached, so the hook bridges to the API itself.
        mockGetTransactionHistory.mockResolvedValue([])
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(endpoints.fetchTransactionHistory).toHaveBeenCalled(),
        )
        await waitFor(() => expect(result.current.hasNextPage).toBe(false))

        expect(result.current.transactions).toEqual([])
    })

    test('bridges again for a second empty account on the same mounted hook', async () => {
        // The bridge is latched per query, not per mount. A latch that survived
        // an account switch left the second account on `hasNextPage: true` with
        // no rows — which consumers render as still-loading, so the tab sat on
        // the skeleton with no way out.
        const secondAddress =
            'SECONDADDRESS12345678901234567890123456789012345678901234'
        mockGetTransactionHistory.mockResolvedValue([])
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })

        const { result, rerender } = renderHook(
            ({ address }: { address: string }) =>
                useTransactionHistoryQuery({
                    accountAddress: address,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper, initialProps: { address: mockAddress } },
        )

        // `hasNextPage` starts false, so wait on the bridge's own call first —
        // waiting on the flag alone would pass before the query even resolved.
        await waitFor(() =>
            expect(endpoints.fetchTransactionHistory).toHaveBeenCalledTimes(1),
        )
        await waitFor(() => expect(result.current.hasNextPage).toBe(false))

        rerender({ address: secondAddress })

        await waitFor(() =>
            expect(endpoints.fetchTransactionHistory).toHaveBeenCalledTimes(2),
        )
        // Settling to false is what lets a consumer distinguish "empty" from
        // "still loading" for the second account.
        await waitFor(() => expect(result.current.hasNextPage).toBe(false))
        expect(result.current.transactions).toEqual([])
    })

    test('requests full-depth pages from the API by default', async () => {
        // Without an explicit limit the endpoint falls back to
        // DEFAULT_ITEMS_PER_PAGE (25), which put a footer spinner every 25
        // rows once the local cache ran out. The hook asks for the endpoint's
        // 100-row ceiling instead.
        mockGetTransactionHistory.mockResolvedValue([])
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })

        renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(endpoints.fetchTransactionHistory).toHaveBeenCalledWith(
                expect.objectContaining({ limit: 100 }),
            ),
        )
        expect(mockGetTransactionHistory).toHaveBeenCalledWith(
            expect.objectContaining({ limit: 100 }),
        )
    })

    test('walks further DB pages before touching the network', async () => {
        // The reported bug: only page 1 came from SQLite, so scrolling back
        // through already-synced history refetched every page over the wire.
        const page = (start: number) =>
            Array.from({ length: 100 }, (_, i) => ({
                ...mockTransaction,
                id: `TX${start + i}`,
                confirmedRound: 12345 - (start + i),
                roundTime: 1704067200 - (start + i),
            }))
        mockGetTransactionHistory
            .mockResolvedValueOnce(page(0))
            .mockResolvedValueOnce(page(100))

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(result.current.transactions).toHaveLength(100)

        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.transactions).toHaveLength(200),
        )

        // Second page came from SQLite, seeded with a round-time cursor.
        expect(mockGetTransactionHistory).toHaveBeenLastCalledWith(
            expect.objectContaining({
                atOrBeforeRoundTime: 1704067200 - 99,
            }),
        )
        expect(endpoints.fetchTransactionHistory).not.toHaveBeenCalled()
    })

    test('drops rows the inclusive DB cursor re-serves', async () => {
        // The cursor includes its boundary round time so an atomic group
        // straddling a page edge isn't cut in half — which means the boundary
        // rows come back and must not be duplicated into the list.
        const first = Array.from({ length: 100 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        const boundary = first[99]
        mockGetTransactionHistory
            .mockResolvedValueOnce(first)
            .mockResolvedValueOnce([
                boundary,
                {
                    ...mockTransaction,
                    id: 'TX_NEW',
                    roundTime: boundary.roundTime,
                },
            ])

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.transactions).toHaveLength(101),
        )

        const ids = result.current.transactions.map(t => t.id)
        expect(ids.filter(id => id === boundary.id)).toHaveLength(1)
        expect(ids).toContain('TX_NEW')
    })

    test('indicates hasNextPage when DB returns full page', async () => {
        // Return 25 items (default limit) to indicate more may exist
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        expect(result.current.transactions).toHaveLength(25)
        expect(result.current.hasNextPage).toBe(true)
    })

    test('fetches next page from API and persists to DB', async () => {
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)

        const nextPageResult = {
            transactions: [
                {
                    ...mockTransaction,
                    id: 'TX_NEXT',
                    confirmedRound: 12000,
                    roundTime: 1704067100,
                },
            ],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 1,
            },
            currentRound: 12350,
        }

        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
            nextPageResult,
        )

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        expect(result.current.hasNextPage).toBe(true)

        // Fetch next page
        result.current.fetchNextPage()

        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        // Should have transactions from both pages
        expect(result.current.transactions).toHaveLength(26)
        expect(result.current.hasNextPage).toBe(false)

        // Should have persisted the API transactions to DB
        expect(mockPersistTransactions).toHaveBeenCalled()

        // Verify before_time is sent as date-only (YYYY-MM-DD), not full ISO datetime
        expect(endpoints.fetchTransactionHistory).toHaveBeenCalledWith(
            expect.objectContaining({
                beforeTime: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
            }),
        )
    })

    test.each([
        { filter: 'asset', filters: { assetId: '31566704' } },
        { filter: 'start date', filters: { afterTime: '2024-01-01' } },
        { filter: 'end date', filters: { beforeTime: '2024-01-31' } },
    ])('does not cache API pages narrowed by $filter', async ({ filters }) => {
        mockGetTransactionHistory.mockResolvedValue([])
        const page = (id: string, nextUrl: string | null) => ({
            transactions: [{ ...mockTransaction, id, roundTime: 1704801600 }],
            pagination: {
                hasNextPage: nextUrl !== null,
                hasPreviousPage: true,
                nextUrl,
                previousUrl: null,
                totalFetched: 1,
            },
            currentRound: 12350,
        })
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
            page('FIRST_API_PAGE', 'CURSOR1'),
        )
        ;(endpoints.fetchMoreTransactions as Mock).mockResolvedValue(
            page('SECOND_API_PAGE', null),
        )

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                    ...filters,
                }),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.transactions.map(tx => tx.id)).toEqual([
                'FIRST_API_PAGE',
            ]),
        )
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.transactions.map(tx => tx.id)).toEqual([
                'FIRST_API_PAGE',
                'SECOND_API_PAGE',
            ]),
        )

        expect(mockPersistTransactions).not.toHaveBeenCalled()
    })

    test('strips API rows that overlap the DB tail by round', async () => {
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)

        // The Pera API only supports day-grain `before_time`, so its first
        // page back can include rows with rounds >= the DB tail. The hook
        // must filter those out client-side using `confirmedRound`.
        const apiOverlap = [
            { ...mockTransaction, id: 'TX24', confirmedRound: 12321 },
            {
                ...mockTransaction,
                id: 'TX_OLDER',
                confirmedRound: 12300,
                roundTime: 1704067200 - 45,
            },
        ]
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: apiOverlap,
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: apiOverlap.length,
            },
            currentRound: 12350,
        })

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        const ids = result.current.transactions.map(tx => tx.id)
        expect(ids).toEqual([...fullPage.map(tx => tx.id), 'TX_OLDER'])
    })

    test('threads accountAddress through to fetchMoreTransactions on a subsequent api page', async () => {
        // The indexer-backed path (fallback networks) has no replayable URL —
        // `fetchMoreTransactions` needs the account address alongside the
        // cursor. This hook already has it in scope, so it must be threaded
        // through on every `fetchMoreTransactions` call, not just the first.
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)

        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: true,
                hasPreviousPage: true,
                nextUrl: 'CURSOR1',
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })
        ;(endpoints.fetchMoreTransactions as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        // DB page -> first api page (the `__load_more_from_api__` sentinel)
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )
        expect(result.current.hasNextPage).toBe(true)

        // First api page -> second api page (a real cursor from `nextUrl`)
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        expect(endpoints.fetchMoreTransactions).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'CURSOR1',
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
                accountAddress: mockAddress,
            }),
        )
    })

    describe('when a page holds rows already in the list', () => {
        const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
        const row = (id: string, confirmedRound: number) => ({
            ...mockTransaction,
            id,
            confirmedRound,
            roundTime: 1704067200 - (12345 - confirmedRound),
        })
        const apiPage = (
            transactions: ReturnType<typeof row>[],
            nextUrl: string | null,
        ) => ({
            transactions,
            pagination: {
                hasNextPage: nextUrl !== null,
                hasPreviousPage: true,
                nextUrl,
                previousUrl: null,
                totalFetched: transactions.length,
            },
            currentRound: 12350,
        })
        const mount = (limit?: number) => {
            const { result, unmount } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope,
                        limit,
                    }),
                { wrapper },
            )
            return {
                result,
                unmount,
                ids: () => result.current.transactions.map(tx => tx.id),
            }
        }

        test('lists each row once when later API pages overlap the cached ones', async () => {
            const cached = [row('A', 12345), row('B', 12344), row('C', 12343)]
            mockGetTransactionHistory.mockResolvedValue(cached)
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
                apiPage(cached.slice(0, 2), 'PAGE2'),
            )
            ;(endpoints.fetchMoreTransactions as Mock)
                .mockResolvedValueOnce(
                    apiPage([row('C', 12343), row('D', 12342)], 'PAGE3'),
                )
                .mockResolvedValueOnce(
                    apiPage([row('D', 12342), row('E', 12341)], null),
                )

            const { result, ids } = mount()
            await waitFor(() => expect(ids()).toEqual(['A', 'B', 'C']))

            // The first API page adds nothing, so the next one is read too.
            result.current.fetchNextPage()
            await waitFor(() => expect(ids()).toEqual(['A', 'B', 'C', 'D']))

            result.current.fetchNextPage()
            await waitFor(() =>
                expect(ids()).toEqual(['A', 'B', 'C', 'D', 'E']),
            )
        })

        test('stops reading ahead at its cap, keeps the cursor and carries on from it', async () => {
            const cached = [row('A', 12345)]
            mockGetTransactionHistory.mockResolvedValue(cached)
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
                apiPage(cached, 'P1'),
            )
            const fetchMore = endpoints.fetchMoreTransactions as Mock
            for (const next of ['P2', 'P3', 'P4', 'P5', 'P6']) {
                fetchMore.mockResolvedValueOnce(apiPage(cached, next))
            }
            fetchMore.mockResolvedValueOnce(
                apiPage([row('A', 12345), row('NEW', 12000)], null),
            )

            const { result, ids } = mount()
            await waitFor(() => expect(ids()).toEqual(['A']))
            result.current.fetchNextPage()
            await waitFor(() => expect(ids()).toEqual(['A', 'NEW']))

            const { data } = queryClient.getQueryCache().findAll()[0].state
            const pages = (
                data as { pages: ReturnType<typeof apiPage>[] }
            ).pages.map(page => [
                page.transactions.map(tx => tx.id),
                page.pagination.nextUrl,
            ])
            expect(pages.slice(1)).toEqual([
                [[], 'P6'],
                [['NEW'], null],
            ])
            expect(fetchMore).toHaveBeenCalledTimes(6)
            expect(fetchMore).toHaveBeenLastCalledWith(
                expect.objectContaining({ url: 'P6' }),
            )
        })

        test('reads no further page once the query is left', async () => {
            const cached = [row('A', 12345)]
            mockGetTransactionHistory.mockResolvedValue(cached)
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
                apiPage(cached, 'P1'),
            )
            let resolveFirst: (
                page: ReturnType<typeof apiPage>,
            ) => void = () => {}
            const fetchMore = endpoints.fetchMoreTransactions as Mock
            fetchMore
                .mockReturnValueOnce(
                    new Promise(resolve => {
                        resolveFirst = resolve
                    }),
                )
                .mockResolvedValue(apiPage(cached, 'P3'))

            const { result, ids, unmount } = mount()
            await waitFor(() => expect(ids()).toEqual(['A']))
            result.current.fetchNextPage()
            await waitFor(() => expect(fetchMore).toHaveBeenCalledTimes(1))

            unmount()
            resolveFirst(apiPage(cached, 'P2'))
            await new Promise(resolve => setTimeout(resolve, 0))

            expect(fetchMore).toHaveBeenCalledTimes(1)
            expect(fetchMore).toHaveBeenCalledWith(
                expect.objectContaining({ signal: expect.any(AbortSignal) }),
            )
        })

        test('aborts the first API request when the query is left, and reads no further page', async () => {
            const cached = [row('A', 12345)]
            mockGetTransactionHistory.mockResolvedValue(cached)
            let resolveFirst: (
                page: ReturnType<typeof apiPage>,
            ) => void = () => {}
            const fetchFirst = endpoints.fetchTransactionHistory as Mock
            fetchFirst.mockReturnValue(
                new Promise(resolve => {
                    resolveFirst = resolve
                }),
            )
            const fetchMore = endpoints.fetchMoreTransactions as Mock
            fetchMore.mockResolvedValue(apiPage(cached, 'P2'))

            const { result, ids, unmount } = mount()
            await waitFor(() => expect(ids()).toEqual(['A']))
            result.current.fetchNextPage()
            await waitFor(() => expect(fetchFirst).toHaveBeenCalledTimes(1))

            unmount()
            const { signal } = fetchFirst.mock.calls[0][0]
            expect(signal?.aborted).toBe(true)
            resolveFirst(apiPage(cached, 'P1'))
            await new Promise(resolve => setTimeout(resolve, 0))

            expect(fetchMore).not.toHaveBeenCalled()
            expect(mockPersistTransactions).not.toHaveBeenCalled()
            const [query] = queryClient.getQueryCache().findAll()
            expect(query.state.status).toBe('success')
            expect(query.state.error).toBeNull()

            const back = mount()
            await waitFor(() => expect(back.ids()).toEqual(['A']))
            back.result.current.fetchNextPage()
            await waitFor(() => expect(fetchFirst).toHaveBeenCalledTimes(2))
        })

        test('gets past a block time with more cached rows than a page', async () => {
            const sameBlock = ['A', 'B', 'C', 'D', 'E'].map(id =>
                row(id, 12345),
            )
            const stored = [...sameBlock, row('OLDER', 12000)]
            mockGetTransactionHistory.mockImplementation(
                async ({ limit }: { limit: number }) => stored.slice(0, limit),
            )

            const { result, ids } = mount(2)
            for (const count of [2, 4, 6]) {
                await waitFor(() => expect(ids()).toHaveLength(count))
                result.current.fetchNextPage()
            }

            expect(ids()).toEqual(stored.map(tx => tx.id))
        })
    })

    test('lists a row the cache never held, in time order, when the API returns it', async () => {
        const row = (id: string, confirmedRound: number) => ({
            ...mockTransaction,
            id,
            confirmedRound,
            roundTime: mockTransaction.roundTime + confirmedRound,
        })
        mockGetTransactionHistory.mockResolvedValue([row('A', 3), row('C', 1)])
        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [row('A', 3), row('B', 2), row('C', 1)],
            pagination: { hasNextPage: false, nextUrl: null },
            currentRound: 12350,
        })

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: { chainId: 'algorand', networkId: 'mainnet' },
                }),
            { wrapper },
        )
        await waitFor(() => expect(result.current.isFetched).toBe(true))
        result.current.fetchNextPage()

        await waitFor(() =>
            expect(result.current.transactions.map(tx => tx.id)).toEqual([
                'A',
                'B',
                'C',
            ]),
        )
    })

    describe('with a date range read from the API', () => {
        const secondsAt = (...at: [number, number, number, number?]) =>
            new Date(...at).getTime() / 1000
        const utcDayOf = (seconds: number) =>
            new Date(seconds * 1000).toISOString().split('T')[0]
        const apiPage = (
            rows: Record<string, number>,
            nextUrl: string | null,
        ) => ({
            transactions: Object.entries(rows).map(([id, roundTime]) => ({
                ...mockTransaction,
                id,
                roundTime,
            })),
            pagination: {
                hasNextPage: nextUrl !== null,
                hasPreviousPage: true,
                nextUrl,
                previousUrl: null,
                totalFetched: Object.keys(rows).length,
            },
            currentRound: 12350,
        })
        const mountRange = () =>
            renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                        afterTime: '2024-01-10',
                        beforeTime: '2024-01-11',
                    }),
                { wrapper },
            )

        beforeEach(() => {
            mockGetTransactionHistory.mockResolvedValue([])
        })

        test('stops reading past trimmed pages when the query is left', async () => {
            let resolveFirst: (
                page: ReturnType<typeof apiPage>,
            ) => void = () => {}
            const fetchFirst = endpoints.fetchTransactionHistory as Mock
            fetchFirst.mockReturnValue(
                new Promise(resolve => {
                    resolveFirst = resolve
                }),
            )
            const fetchMore = endpoints.fetchMoreTransactions as Mock
            fetchMore.mockResolvedValue(
                apiPage({ JAN10: secondsAt(2024, 0, 10) }, null),
            )

            const { unmount } = mountRange()
            await waitFor(() => expect(fetchFirst).toHaveBeenCalledTimes(1))

            unmount()
            expect(fetchFirst.mock.calls[0][0].signal?.aborted).toBe(true)
            resolveFirst(apiPage({ JAN12: secondsAt(2024, 0, 12) }, 'CURSOR1'))
            await new Promise(resolve => setTimeout(resolve, 0))

            expect(fetchMore).not.toHaveBeenCalled()
        })

        test('asks for the UTC days the range touches and keeps the device days', async () => {
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
                apiPage(
                    {
                        JAN12: secondsAt(2024, 0, 12),
                        JAN11: secondsAt(2024, 0, 11, 23),
                        JAN10: secondsAt(2024, 0, 10),
                        JAN9: secondsAt(2024, 0, 9, 23),
                    },
                    'CURSOR1',
                ),
            )

            const { result } = mountRange()

            await waitFor(() =>
                expect(result.current.transactions.map(tx => tx.id)).toEqual([
                    'JAN11',
                    'JAN10',
                ]),
            )
            expect(result.current.hasNextPage).toBe(false)
            expect(endpoints.fetchTransactionHistory).toHaveBeenCalledWith(
                expect.objectContaining({
                    afterTime: utcDayOf(secondsAt(2024, 0, 10)),
                    beforeTime: utcDayOf(secondsAt(2024, 0, 12) - 1),
                }),
            )
        })

        test('reads on when a page holds only rows newer than the range', async () => {
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue(
                apiPage({ JAN12: secondsAt(2024, 0, 12) }, 'CURSOR1'),
            )
            ;(endpoints.fetchMoreTransactions as Mock).mockResolvedValue(
                apiPage({ JAN11: secondsAt(2024, 0, 11, 23) }, null),
            )

            const { result } = mountRange()

            await waitFor(() =>
                expect(result.current.transactions.map(tx => tx.id)).toEqual([
                    'JAN11',
                ]),
            )
        })
    })

    test('threads assetId/afterTime/beforeTime/limit through to fetchMoreTransactions on a subsequent api page', async () => {
        // Regression coverage: on indexer-backed (fallback) networks the
        // next-token does not encode filters the way the Pera path's
        // absolute next-URL does, so this hook must re-send them on every
        // page rather than only on the first — otherwise a filtered list
        // (one asset, or a date range) silently widens back to everything
        // from page 2 onward.
        //
        // Deliberately shorter than the custom `limit: 50` below: a DB page
        // that doesn't fill means SQLite is exhausted, so the next page is the
        // api page this test exercises rather than another DB read.
        const fullPage = Array.from({ length: 25 }, (_, i) => ({
            ...mockTransaction,
            id: `TX${i}`,
            confirmedRound: 12345 - i,
            roundTime: 1704067200 - i,
        }))
        mockGetTransactionHistory.mockResolvedValue(fullPage)

        ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: true,
                hasPreviousPage: true,
                nextUrl: 'CURSOR1',
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })
        ;(endpoints.fetchMoreTransactions as Mock).mockResolvedValue({
            transactions: [],
            pagination: {
                hasNextPage: false,
                hasPreviousPage: true,
                nextUrl: null,
                previousUrl: null,
                totalFetched: 0,
            },
            currentRound: 12350,
        })

        const { result } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'testnet',
                    } as const,
                    assetId: '31566704',
                    afterTime: '2025-02-01',
                    beforeTime: '2025-02-13',
                    limit: 50,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        // DB page -> first api page (the `__load_more_from_api__` sentinel)
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        // First api page -> second api page (a real cursor from `nextUrl`)
        result.current.fetchNextPage()
        await waitFor(() =>
            expect(result.current.isFetchingNextPage).toBe(false),
        )

        expect(endpoints.fetchMoreTransactions).toHaveBeenCalledWith(
            expect.objectContaining({
                url: 'CURSOR1',
                scope: {
                    chainId: 'algorand',
                    networkId: 'testnet',
                } as const,
                accountAddress: mockAddress,
                assetId: '31566704',
                afterTime: new Date(2025, 1, 1).toISOString().split('T')[0],
                beforeTime: new Date(2025, 1, 13, 23, 59, 59)
                    .toISOString()
                    .split('T')[0],
                limit: 50,
            }),
        )
    })

    test('keeps the transactions array identity stable across re-renders', async () => {
        const { result, rerender } = renderHook(
            () =>
                useTransactionHistoryQuery({
                    accountAddress: mockAddress,
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                }),
            { wrapper },
        )

        await waitFor(() => expect(result.current.isLoading).toBe(false))

        const firstIdentity = result.current.transactions
        rerender()

        expect(result.current.transactions).toBe(firstIdentity)
    })

    describe('pending submission entries', () => {
        beforeEach(() => {
            mockGetOpenSubmissionAttempts.mockReset()
            mockGetOpenSubmissionAttempts.mockResolvedValue([])
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
                transactions: [],
                pagination: { hasNextPage: false, nextUrl: null },
                currentRound: 12350,
            })
        })

        const pendingAttempt = (overrides: Record<string, unknown> = {}) => ({
            id: 'ATTEMPT-1',
            network: 'mainnet',
            txIds: ['PENDING-TX-1'],
            intentKey: null,
            flow: 'generic',
            sender: mockAddress,
            status: 'submitted',
            chainData: null,
            nonce: null,
            createdAt: 1704067200000,
            resolvedAt: null,
            ...overrides,
        })

        test('prepends open attempts as pending rows on the first unfiltered page', async () => {
            mockGetOpenSubmissionAttempts.mockResolvedValue([pendingAttempt()])
            mockGetTransactionHistory.mockResolvedValue([])

            const { result } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                    }),
                { wrapper },
            )

            await waitFor(() => expect(result.current.isFetched).toBe(true))
            expect(result.current.transactions).toHaveLength(1)
            expect(result.current.transactions[0]).toMatchObject({
                id: 'PENDING-TX-1',
                txType: '',
                chainData: null,
                confirmedRound: 0,
                status: 'pending',
            })
        })

        test('loads the newest confirmed rows behind a pending one when none is cached', async () => {
            mockGetOpenSubmissionAttempts.mockResolvedValue([
                pendingAttempt(),
                pendingAttempt({ id: 'ATTEMPT-2', txIds: ['LANDED'] }),
            ])
            mockGetTransactionHistory.mockResolvedValue([])
            ;(endpoints.fetchTransactionHistory as Mock).mockResolvedValue({
                transactions: [
                    { ...mockTransaction, id: 'LANDED' },
                    mockTransaction,
                ],
                pagination: { hasNextPage: false, nextUrl: null },
                currentRound: 12350,
            })

            const { result } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                    }),
                { wrapper },
            )

            await waitFor(() =>
                expect(
                    result.current.transactions.map(({ id, status }) => [
                        id,
                        status,
                    ]),
                ).toEqual([
                    ['PENDING-TX-1', 'pending'],
                    ['LANDED', undefined],
                    ['TX123', undefined],
                ]),
            )
        })

        test('dedupes a pending entry against an already-confirmed row of the same txid', async () => {
            mockGetOpenSubmissionAttempts.mockResolvedValue([pendingAttempt()])
            mockGetTransactionHistory.mockResolvedValue([
                { ...mockTransaction, id: 'PENDING-TX-1' },
            ])

            const { result } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                    }),
                { wrapper },
            )

            await waitFor(() => expect(result.current.isFetched).toBe(true))
            expect(result.current.transactions).toHaveLength(1)
            // The real row wins: a synthetic pending entry must never shadow a
            // transaction SQLite already holds, or the amount and interpreted
            // meaning disappear until the reconciler settles.
            expect(result.current.transactions[0]!.confirmedRound).toBe(12345)
            expect(result.current.transactions[0]!.amount).not.toBeNull()
        })

        test('only merges pending rows sent by the viewing account', async () => {
            mockGetOpenSubmissionAttempts.mockResolvedValue([pendingAttempt()])
            mockGetTransactionHistory.mockResolvedValue([])

            const { result } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                    }),
                { wrapper },
            )

            await waitFor(() => expect(result.current.isFetched).toBe(true))
            expect(result.current.transactions).toHaveLength(1)
            expect(result.current.transactions[0]!.id).toBe('PENDING-TX-1')
            // Scoping happens in SQL, not by post-filtering every account's rows.
            expect(mockGetOpenSubmissionAttempts).toHaveBeenCalledWith({
                scope: {
                    chainId: 'algorand',
                    networkId: 'mainnet',
                } as const,
                sender: mockAddress,
                limit: expect.any(Number),
            })
        })

        test('does not merge pending rows on filtered views', async () => {
            mockGetOpenSubmissionAttempts.mockResolvedValue([pendingAttempt()])
            mockGetTransactionHistory.mockResolvedValue([])

            const { result } = renderHook(
                () =>
                    useTransactionHistoryQuery({
                        accountAddress: mockAddress,
                        scope: {
                            chainId: 'algorand',
                            networkId: 'mainnet',
                        } as const,
                        assetId: '123',
                    }),
                { wrapper },
            )

            await waitFor(() => expect(result.current.isFetched).toBe(true))
            expect(result.current.transactions).toHaveLength(0)
            expect(mockGetOpenSubmissionAttempts).not.toHaveBeenCalled()
        })
    })
})
