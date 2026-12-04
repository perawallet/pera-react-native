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

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, render } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import {
    i18nKey,
    type ChainScope,
    type TransactionRecord,
    type TransactionSummary,
} from '@perawallet/wallet-core-chain-contract'
import {
    hasCachedHistoryRows,
    summarizeHistoryItem,
    useSuspectedPoisoningQuery,
    useTransactionHistoryQuery,
    useTransactionRecordsQuery,
    type SuspectedPoisoning,
    type TransactionHistoryItem,
    type UseTransactionHistoryQueryResult,
    type UseTransactionRecordsQueryResult,
} from '@perawallet/wallet-core-transactions'
import { createChainProvider } from '@test-utils/chainProvider'
import { TransactionHistoryFeed } from '../../components/TransactionHistoryFeed'
import {
    useActivity,
    type UseActivityParams,
    type UseActivityResult,
} from '../useActivity'

const provider = vi.hoisted(() => ({ current: undefined as unknown }))
vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider.current,
}))
beforeAll(() => {
    provider.current = createChainProvider()
})

const ALGORAND: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const ETHEREUM: ChainScope = { chainId: 'ethereum', networkId: 'mainnet' }

const mocks = vi.hoisted(() => ({
    account: {
        chains: {
            algorand: { address: 'ALGOADDR' },
            ethereum: { address: '0xme' },
        },
    },
    sources: [] as { address: string; scope: unknown }[],
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useSelectedAccount: () => mocks.account,
    useAccountHoldingSources: () => mocks.sources,
    chainAccountOf: (
        account: typeof mocks.account,
        chainId: keyof typeof mocks.account.chains,
    ) => account.chains[chainId],
}))

vi.mock('@perawallet/wallet-core-transactions', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-transactions')
    >()),
    hasCachedHistoryRows: vi.fn(),
    summarizeHistoryItem: vi.fn(),
    useSuspectedPoisoningQuery: vi.fn(),
    useTransactionHistoryQuery: vi.fn(),
    useTransactionRecordsQuery: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    formatISODate: (date: Date) => date.toISOString().split('T')[0],
}))

vi.mock('../useKnownAddresses', () => ({
    useKnownAddresses: () => ({
        knownAddresses: [],
        isPending: false,
        hasSenderHistory: true,
    }),
}))

vi.mock('@hooks/useSyncRefresh', () => ({
    useSyncRefresh: () => ({ isRefreshing: false, refresh: vi.fn() }),
}))

const historyResult = (
    overrides: Partial<UseTransactionHistoryQueryResult> = {},
): UseTransactionHistoryQueryResult => ({
    transactions: [],
    isLoading: false,
    isFetched: true,
    isFetching: false,
    isFetchingNextPage: false,
    isError: false,
    isPaused: false,
    error: null,
    hasNextPage: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
})

const recordsResult = (
    overrides: Partial<UseTransactionRecordsQueryResult> = {},
): UseTransactionRecordsQueryResult => ({
    records: [],
    isLoading: false,
    isFetched: true,
    isFetching: false,
    isFetchingNextPage: false,
    isError: false,
    isNextPageError: false,
    error: null,
    hasNextPage: false,
    isSearchPaused: false,
    fetchNextPage: vi.fn(),
    refetch: vi.fn(),
    ...overrides,
})

// 2024-01-01T00:00:00Z in seconds.
const JAN_1 = 1_704_067_200

const algoTransaction = (id: string, seconds: number) =>
    ({ id, sender: 'ALGOADDR', roundTime: seconds }) as TransactionHistoryItem

const ALGO_SEND: TransactionSummary = {
    kind: 'transfer',
    title: { key: i18nKey('transactions.list_item.send') },
    icon: 'send',
    direction: 'out',
    counterparty: 'RECEIVER',
    amount: {
        assetRef: { chainId: 'algorand', assetId: '0' },
        value: new Decimal(1_500_000),
        display: { symbol: 'ALGO', decimals: 6 },
    },
}

const ethRecord = (
    id: string,
    seconds: number,
    overrides: Partial<TransactionRecord> = {},
): TransactionRecord => ({
    id,
    scope: ETHEREUM,
    status: 'confirmed',
    timestamp: seconds * 1000,
    initiator: '0xsender',
    chainData: { family: 'evm' },
    summary: {
        kind: 'token-transfer',
        title: { key: i18nKey('transactions.list_item.receive') },
        icon: 'receive',
        direction: 'in',
        counterparty: '0xsender',
        amount: {
            assetRef: { chainId: 'ethereum', assetId: 'native' },
            value: new Decimal('250000000000000000'),
            display: { symbol: 'ETH', decimals: 18 },
        },
    },
    ...overrides,
})

const renderActivity = (params: UseActivityParams = {}) => {
    const result: { current: UseActivityResult } = {
        current: undefined as unknown as UseActivityResult,
    }
    const Harness = () => {
        result.current = useActivity(params)
        return (
            <>
                {result.current.feeds.map(feed => (
                    <TransactionHistoryFeed
                        key={feed.feedKey}
                        {...feed}
                    />
                ))}
            </>
        )
    }
    render(<Harness />)
    return result
}

describe('useActivity', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.sources = [
            { address: 'ALGOADDR', scope: ALGORAND },
            { address: '0xme', scope: ETHEREUM },
        ]
        vi.mocked(hasCachedHistoryRows).mockImplementation(
            chainId => chainId === 'algorand',
        )
        vi.mocked(summarizeHistoryItem).mockReturnValue(ALGO_SEND)
        vi.mocked(useSuspectedPoisoningQuery).mockReturnValue({
            data: new Map(),
        })
        // Stable per answer, as a query's are: a fresh array each render would
        // re-report every feed forever.
        const history = historyResult({
            transactions: [algoTransaction('ALGO_TX', JAN_1 + 60)],
        })
        const noHistory = historyResult()
        const records = recordsResult({ records: [ethRecord('0xeth', JAN_1)] })
        const noRecords = recordsResult()
        vi.mocked(useTransactionHistoryQuery).mockImplementation(
            ({ isEnabled }) => (isEnabled ? history : noHistory),
        )
        vi.mocked(useTransactionRecordsQuery).mockImplementation(
            ({ isEnabled }) => (isEnabled ? records : noRecords),
        )
    })

    it('reads cached rows on a chain that keeps them and records on one that does not', () => {
        const result = renderActivity()

        expect(useTransactionHistoryQuery).toHaveBeenCalledWith(
            expect.objectContaining({ scope: ALGORAND, isEnabled: true }),
        )
        expect(useTransactionRecordsQuery).toHaveBeenCalledWith(
            expect.objectContaining({ scope: ALGORAND, isEnabled: false }),
        )
        expect(useTransactionRecordsQuery).toHaveBeenCalledWith(
            expect.objectContaining({ scope: ETHEREUM, isEnabled: true }),
        )
        expect(useTransactionHistoryQuery).toHaveBeenCalledWith(
            expect.objectContaining({ scope: ETHEREUM, isEnabled: false }),
        )
        expect(result.current.rows.map(row => row.txId)).toEqual([
            'ALGO_TX',
            '0xeth',
        ])
    })

    it('maps each entry to a neutral row read from its summary', () => {
        const result = renderActivity()

        expect(result.current.rows).toEqual([
            expect.objectContaining({
                key: 'algorand:ALGO_TX',
                chainId: 'algorand',
                direction: 'out',
                counterparty: 'RECEIVER',
                amount: new Decimal('1.5'),
                symbol: 'ALGO',
                decimals: 6,
                status: 'confirmed',
                timestamp: new Date((JAN_1 + 60) * 1000),
            }),
            expect.objectContaining({
                chainId: 'ethereum',
                direction: 'in',
                amount: new Decimal('0.25'),
                symbol: 'ETH',
            }),
        ])
        expect(summarizeHistoryItem).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'ALGO_TX' }),
            'ALGOADDR',
            'algorand',
        )
    })

    it("filters to the asset's chain and asset, showing that asset's leg", () => {
        vi.mocked(summarizeHistoryItem).mockReturnValue({
            ...ALGO_SEND,
            kind: 'swap',
            direction: 'in',
            balanceChanges: [
                {
                    assetRef: { chainId: 'algorand', assetId: '0' },
                    value: new Decimal(-2_000_000),
                    display: { symbol: 'ALGO', decimals: 6 },
                },
                {
                    assetRef: { chainId: 'algorand', assetId: '31566704' },
                    value: new Decimal(3_000_000),
                    display: { symbol: 'USDC', decimals: 6 },
                },
            ],
        })

        const result = renderActivity({ assetId: '0', chainId: 'algorand' })

        expect(useTransactionRecordsQuery).not.toHaveBeenCalledWith(
            expect.objectContaining({ scope: ETHEREUM }),
        )
        expect(useTransactionHistoryQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                scope: ALGORAND,
                assetId: '0',
                isEnabled: true,
            }),
        )
        expect(result.current.rows).toEqual([
            expect.objectContaining({
                txId: 'ALGO_TX',
                direction: 'out',
                amount: new Decimal(2),
                symbol: 'ALGO',
            }),
        ])
    })

    it('respects the limit and reports more beyond it', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({
                records: [
                    ethRecord('0x3', JAN_1 + 3),
                    ethRecord('0x2', JAN_1 + 2),
                    ethRecord('0x1', JAN_1 + 1),
                ],
            }),
        )

        const result = renderActivity({ limit: 2 })

        expect(result.current.rows.map(row => row.txId)).toEqual(['0x3', '0x2'])
        expect(result.current.hasMore).toBe(true)
    })

    it('leaves out an entry suspected of address poisoning', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({
                records: [
                    ethRecord('0xreal', JAN_1 + 2),
                    ethRecord('0xpoison', JAN_1 + 1),
                ],
            }),
        )
        vi.mocked(useSuspectedPoisoningQuery).mockReturnValue({
            data: new Map([['0xpoison', {} as SuspectedPoisoning]]),
        })

        const result = renderActivity()

        expect(result.current.rows.map(row => row.txId)).toEqual(['0xreal'])
    })

    it('keeps a replaced record apart from a failed one', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({
                records: [
                    ethRecord('0xpending', JAN_1 + 2, { status: 'pending' }),
                    ethRecord('0xreplaced', JAN_1 + 1, {
                        status: 'replaced',
                    }),
                ],
            }),
        )

        const result = renderActivity()

        expect(result.current.rows.map(row => row.status)).toEqual([
            'pending',
            'replaced',
        ])
    })

    it('loads the next page while one remains', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        const fetchNextPage = vi.fn()
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({
                records: [ethRecord('0x1', JAN_1)],
                hasNextPage: true,
                fetchNextPage,
            }),
        )

        const result = renderActivity()

        expect(result.current.hasMore).toBe(true)
        act(() => result.current.fetchMore())

        expect(fetchNextPage).toHaveBeenCalledTimes(1)
    })

    it.each([
        ['not a number', Number.NaN],
        ['negative', -4],
    ])(
        'renders a row whose decimals are %s, read as whole units',
        (_label, decimals) => {
            mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
            const record = ethRecord('0xodd', JAN_1)
            vi.mocked(useTransactionRecordsQuery).mockReturnValue(
                recordsResult({
                    records: [
                        {
                            ...record,
                            summary: {
                                ...record.summary,
                                amount: {
                                    assetRef: {
                                        chainId: 'ethereum',
                                        assetId: '0xtoken',
                                    },
                                    value: new Decimal(7),
                                    display: { symbol: 'TKN', decimals },
                                },
                            },
                        },
                    ],
                }),
            )

            const result = renderActivity()

            expect(result.current.rows).toEqual([
                expect.objectContaining({
                    amount: new Decimal(7),
                    decimals: 0,
                }),
            ])
        },
    )

    it("shows no amount for a row that didn't move the filtered asset", () => {
        const result = renderActivity({
            assetId: '31566704',
            chainId: 'algorand',
        })

        expect(result.current.rows).toEqual([
            expect.objectContaining({ txId: 'ALGO_TX', amount: null }),
        ])
    })

    it('gives a record still in flight no time', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({
                records: [
                    {
                        ...ethRecord('0xinflight', JAN_1),
                        status: 'pending',
                        timestamp: undefined,
                    },
                ],
            }),
        )

        const result = renderActivity()

        expect(result.current.rows[0]?.timestamp).toBeNull()
    })

    describe('a paused search', () => {
        const pausedWith = (records: TransactionRecord[]) => {
            mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
            const fetchNextPage = vi.fn()
            vi.mocked(useTransactionRecordsQuery).mockReturnValue(
                recordsResult({
                    records,
                    hasNextPage: true,
                    isSearchPaused: true,
                    fetchNextPage,
                }),
            )
            return fetchNextPage
        }

        it('offers Search older, never "no activity", with nothing listed', () => {
            pausedWith([])

            const result = renderActivity()

            expect(result.current.listState).toBe('search-older')
            expect(result.current.hasMore).toBe(true)
        })

        it('stays paused at the end of the list and resumes only on Search older', () => {
            const fetchNextPage = pausedWith([ethRecord('0x1', JAN_1)])

            const result = renderActivity()
            expect(result.current.listState).toBe('rows')
            expect(result.current.isSearchPaused).toBe(true)

            act(() => result.current.fetchMore())
            expect(fetchNextPage).not.toHaveBeenCalled()

            act(() => result.current.searchOlder())
            expect(fetchNextPage).toHaveBeenCalledTimes(1)
        })
    })

    it('says there is no activity only once nothing more can load', () => {
        mocks.sources = [{ address: '0xme', scope: ETHEREUM }]
        vi.mocked(useTransactionRecordsQuery).mockReturnValue(recordsResult())

        expect(renderActivity().current.listState).toBe('empty')

        vi.mocked(useTransactionRecordsQuery).mockReturnValue(
            recordsResult({ isError: true, error: new Error('503') }),
        )

        expect(renderActivity().current.listState).toBe('failed')
    })
})
