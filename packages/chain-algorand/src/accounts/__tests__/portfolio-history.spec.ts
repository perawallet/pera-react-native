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

import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { setupServer } from 'msw/node'
import { http, HttpResponse } from 'msw'
import { Decimal } from 'decimal.js'
import { PeraNetworkError } from '@perawallet/wallet-core-shared'
import {
    ALGORAND_PORTFOLIO_HISTORY_MAX_ADDRESSES,
    fetchAlgorandHoldingBalanceHistory,
    fetchAlgorandPortfolioHistory,
} from '../portfolio-history'

const server = setupServer()
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }))
afterEach(() => server.resetHandlers())
afterAll(() => server.close())

const record = (pattern: string, body: unknown, status = 200) => {
    const seen: URL[] = []
    server.use(
        http.get(pattern, ({ request }) => {
            seen.push(new URL(request.url))
            return status === 204
                ? new HttpResponse(null, { status })
                : HttpResponse.json(body as Record<string, unknown>, {
                      status,
                  })
        }),
    )
    return seen
}

const makeAddresses = (count: number) =>
    Array.from({ length: count }, (_, i) => String(i).padStart(58, 'A'))

const wirePoint = (datetime: string, usd: string, algo: string) => ({
    datetime,
    usd_value: usd,
    algo_value: algo,
    round: 1,
})

// Answers each request with the series registered for its first address, or
// `fallback` when none matches.
const recordPerChunk = (
    seriesByFirstAddress: Record<string, () => HttpResponse>,
    fallback: () => HttpResponse = () => HttpResponse.json({ results: [] }),
) => {
    const seen: URL[] = []
    server.use(
        http.get('*/v1/wallet/wealth/', ({ request }) => {
            const url = new URL(request.url)
            seen.push(url)
            const first = url.searchParams
                .get('account_addresses')!
                .split(',')[0]!
            return (seriesByFirstAddress[first] ?? fallback)()
        }),
    )
    return seen
}

describe('fetchAlgorandPortfolioHistory', () => {
    it('requests the wealth endpoint with the addresses and period', async () => {
        const seen = record('*/v1/wallet/wealth/', { results: [] })

        await fetchAlgorandPortfolioHistory(['A', 'B'], 'one-week', 'mainnet')

        expect(seen).toHaveLength(1)
        expect(seen[0]!.pathname).toBe('/v1/wallet/wealth/')
        expect(Object.fromEntries(seen[0]!.searchParams)).toEqual({
            account_addresses: 'A,B',
            period: 'one-week',
        })
    })

    it('maps wire values to points', async () => {
        record('*/v1/wallet/wealth/', {
            results: [
                {
                    datetime: '2024-01-01T00:00:00Z',
                    usd_value: '100.5',
                    algo_value: '500',
                    round: 12345,
                },
            ],
        })

        await expect(
            fetchAlgorandPortfolioHistory(['A'], 'one-day', 'mainnet'),
        ).resolves.toEqual([
            {
                timestamp: Date.parse('2024-01-01T00:00:00Z'),
                usdValue: new Decimal('100.5'),
                nativeValue: new Decimal('500'),
            },
        ])
    })

    it('answers an empty chart for a 204 or an empty body', async () => {
        record('*/v1/wallet/wealth/', null, 204)

        await expect(
            fetchAlgorandPortfolioHistory(['A'], 'one-day', 'mainnet'),
        ).resolves.toEqual([])

        server.resetHandlers()
        record('*/v1/wallet/wealth/', {})

        await expect(
            fetchAlgorandPortfolioHistory(['A'], 'one-day', 'mainnet'),
        ).resolves.toEqual([])
    })

    it('sends one request when the addresses fit in a single batch', async () => {
        const addresses = makeAddresses(
            ALGORAND_PORTFOLIO_HISTORY_MAX_ADDRESSES,
        )
        const seen = record('*/v1/wallet/wealth/', { results: [] })

        await fetchAlgorandPortfolioHistory(addresses, 'one-week', 'mainnet')

        expect(seen).toHaveLength(1)
        expect(seen[0]!.searchParams.get('account_addresses')).toBe(
            addresses.join(','),
        )
    })

    it('splits a large wallet into batches that each fit the edge URL limit', async () => {
        const addresses = makeAddresses(273)
        const seen = record('*/v1/wallet/wealth/', { results: [] })

        await fetchAlgorandPortfolioHistory(addresses, 'one-month', 'mainnet')

        const sent = seen.map(url =>
            url.searchParams.get('account_addresses')!.split(','),
        )
        expect(sent).toEqual([
            addresses.slice(0, 100),
            addresses.slice(100, 200),
            addresses.slice(200),
        ])
        expect(seen.map(url => url.searchParams.get('period'))).toEqual([
            'one-month',
            'one-month',
            'one-month',
        ])
        for (const url of seen) {
            expect(url.href.length).toBeLessThan(8192)
        }
    })

    it('sums the batches per timestamp', async () => {
        const addresses = makeAddresses(250)
        recordPerChunk({
            [addresses[0]!]: () =>
                HttpResponse.json({
                    results: [
                        wirePoint('2024-01-01T00:00:00Z', '10', '1'),
                        wirePoint('2024-01-02T00:00:00Z', '20', '2'),
                    ],
                }),
            [addresses[100]!]: () =>
                HttpResponse.json({
                    results: [
                        wirePoint('2024-01-01T00:00:00Z', '1.5', '0.5'),
                        wirePoint('2024-01-02T00:00:00Z', '2.5', '1.5'),
                    ],
                }),
            [addresses[200]!]: () =>
                HttpResponse.json({
                    results: [
                        wirePoint('2024-01-01T00:00:00Z', '100', '10'),
                        wirePoint('2024-01-02T00:00:00Z', '200', '20'),
                    ],
                }),
        })

        await expect(
            fetchAlgorandPortfolioHistory(addresses, 'one-day', 'mainnet'),
        ).resolves.toEqual([
            {
                timestamp: Date.parse('2024-01-01T00:00:00Z'),
                usdValue: new Decimal('111.5'),
                nativeValue: new Decimal('11.5'),
            },
            {
                timestamp: Date.parse('2024-01-02T00:00:00Z'),
                usdValue: new Decimal('222.5'),
                nativeValue: new Decimal('23.5'),
            },
        ])
    })

    it('counts a batch as zero before its first point and carries its last point forward', async () => {
        const addresses = makeAddresses(150)
        recordPerChunk({
            [addresses[0]!]: () =>
                HttpResponse.json({
                    results: [
                        wirePoint('2024-01-01T00:00:00Z', '10', '1'),
                        wirePoint('2024-01-03T00:00:00Z', '30', '3'),
                    ],
                }),
            [addresses[100]!]: () =>
                HttpResponse.json({
                    results: [
                        wirePoint('2024-01-02T00:00:00Z', '5', '0.5'),
                        wirePoint('2024-01-03T00:00:00Z', '6', '0.6'),
                    ],
                }),
        })

        await expect(
            fetchAlgorandPortfolioHistory(addresses, 'one-day', 'mainnet'),
        ).resolves.toEqual([
            {
                timestamp: Date.parse('2024-01-01T00:00:00Z'),
                usdValue: new Decimal('10'),
                nativeValue: new Decimal('1'),
            },
            {
                timestamp: Date.parse('2024-01-02T00:00:00Z'),
                usdValue: new Decimal('15'),
                nativeValue: new Decimal('1.5'),
            },
            {
                timestamp: Date.parse('2024-01-03T00:00:00Z'),
                usdValue: new Decimal('36'),
                nativeValue: new Decimal('3.6'),
            },
        ])
    })

    it('adds nothing for a batch that answers 204 or an empty body', async () => {
        const addresses = makeAddresses(250)
        const seen = recordPerChunk({
            [addresses[0]!]: () =>
                HttpResponse.json({
                    results: [wirePoint('2024-01-01T00:00:00Z', '10', '1')],
                }),
            [addresses[100]!]: () => new HttpResponse(null, { status: 204 }),
            [addresses[200]!]: () => HttpResponse.json({}),
        })

        await expect(
            fetchAlgorandPortfolioHistory(addresses, 'one-day', 'mainnet'),
        ).resolves.toEqual([
            {
                timestamp: Date.parse('2024-01-01T00:00:00Z'),
                usdValue: new Decimal('10'),
                nativeValue: new Decimal('1'),
            },
        ])
        expect(seen).toHaveLength(3)
    })

    it('rejects when any batch fails rather than returning a partial total', async () => {
        const addresses = makeAddresses(250)
        recordPerChunk(
            {
                [addresses[100]!]: () =>
                    HttpResponse.json({ detail: 'too large' }, { status: 431 }),
            },
            () =>
                HttpResponse.json({
                    results: [wirePoint('2024-01-01T00:00:00Z', '10', '1')],
                }),
        )

        await expect(
            fetchAlgorandPortfolioHistory(addresses, 'one-day', 'mainnet'),
        ).rejects.toBeInstanceOf(PeraNetworkError)
    })

    it('sends no request for an empty address list', async () => {
        const seen = record('*/v1/wallet/wealth/', { results: [] })

        await expect(
            fetchAlgorandPortfolioHistory([], 'one-day', 'mainnet'),
        ).resolves.toEqual([])
        expect(seen).toHaveLength(0)
    })
})

describe('fetchAlgorandHoldingBalanceHistory', () => {
    it('requests the balance-history endpoint with the period only', async () => {
        const seen = record('*/v1/accounts/ADDR/assets/31566704/*', {
            results: [],
        })

        await fetchAlgorandHoldingBalanceHistory(
            'ADDR',
            '31566704',
            'one-month',
            'testnet',
        )

        expect(seen).toHaveLength(1)
        expect(seen[0]!.pathname).toBe(
            '/v1/accounts/ADDR/assets/31566704/balance-history/',
        )
        expect(Object.fromEntries(seen[0]!.searchParams)).toEqual({
            period: 'one-month',
        })
    })

    it('maps wire values to points, treating a missing amount or value as zero', async () => {
        record('*/v1/accounts/ADDR/assets/7/*', {
            results: [
                {
                    datetime: '2024-01-01T00:00:00Z',
                    amount: '10.5',
                    usd_value: '25',
                    round: 1,
                },
                {
                    datetime: '2024-01-02T00:00:00Z',
                    amount: null,
                    usd_value: null,
                    round: 2,
                },
            ],
        })

        await expect(
            fetchAlgorandHoldingBalanceHistory(
                'ADDR',
                '7',
                'one-day',
                'mainnet',
            ),
        ).resolves.toEqual([
            {
                timestamp: Date.parse('2024-01-01T00:00:00Z'),
                amount: new Decimal('10.5'),
                usdValue: new Decimal(25),
            },
            {
                timestamp: Date.parse('2024-01-02T00:00:00Z'),
                amount: new Decimal(0),
                usdValue: new Decimal(0),
            },
        ])
    })

    it('answers an empty chart for a 204', async () => {
        record('*/v1/accounts/ADDR/assets/7/*', null, 204)

        await expect(
            fetchAlgorandHoldingBalanceHistory(
                'ADDR',
                '7',
                'one-day',
                'mainnet',
            ),
        ).resolves.toEqual([])
    })

    it('answers an empty chart for a 404', async () => {
        record('*/v1/accounts/ADDR/assets/7/*', { detail: 'Not found.' }, 404)

        await expect(
            fetchAlgorandHoldingBalanceHistory(
                'ADDR',
                '7',
                'one-day',
                'mainnet',
            ),
        ).resolves.toEqual([])
    })

    it('still rejects for a 400', async () => {
        record('*/v1/accounts/ADDR/assets/7/*', { detail: 'Bad.' }, 400)

        await expect(
            fetchAlgorandHoldingBalanceHistory(
                'ADDR',
                '7',
                'one-day',
                'mainnet',
            ),
        ).rejects.toMatchObject({ status: 400 })
    })
})
