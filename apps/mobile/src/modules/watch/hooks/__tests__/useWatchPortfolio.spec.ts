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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook } from '@testing-library/react'
import { Decimal } from 'decimal.js'
import { useWatchPortfolio } from '../useWatchPortfolio'

type Point = { preferredValue: Decimal | null }

const state = vi.hoisted(() => ({
    totals: vi.fn(),
    history: vi.fn(),
    totalsResult: {} as Record<string, unknown>,
    historyResult: {} as Record<string, unknown>,
    perAccountHistory: vi.fn(),
    accountHistories: {} as Record<string, { usdValue: unknown }[] | undefined>,
    combined: undefined as { inputs: unknown[]; value: unknown } | undefined,
}))

// Returns the last result while each account's data is unchanged, as the
// real one's combine does.
const perAccountHistory = (addresses: string[]) => {
    const inputs = addresses.map(address => state.accountHistories[address])
    const cached = state.combined
    if (
        cached?.inputs.length === inputs.length &&
        cached.inputs.every((input, index) => input === inputs[index])
    ) {
        return cached.value
    }
    const value = { histories: inputs.map(input => input ?? null) }
    state.combined = { inputs, value }
    return value
}

vi.mock('@perawallet/wallet-core-accounts', () => ({
    addressOn: (account: { address?: string }) => account.address,
    accountKindIdOf: (account: { kind?: string }) => account.kind ?? 'algo25',
    accountValueKey: (chainId: string, address: string) =>
        `${chainId}|${address}`,
    accountKindGlyph: (kindId: string) =>
        kindId === 'mystery' ? undefined : `accounts/glyph/${kindId}-account`,
    getAccountDisplayName: (account: { name: string }) => account.name,
    useAccountValueTotalsQuery: (...args: unknown[]) => {
        state.totals(...args)
        return state.totalsResult
    },
    usePerAccountHistoryQuery: (...args: unknown[]) => {
        state.perAccountHistory(...args)
        return perAccountHistory(args[0] as string[])
    },
    useAccountBalancesHistoryQuery: (...args: unknown[]) => {
        state.history(...args)
        return state.historyResult
    },
}))

// Doubles USD so a missing conversion shows in the numbers. Defined once, as
// the real one is memoized: a new function per render would defeat the memos.
const usdToPreferred = vi.hoisted(
    () => (usd: { mul: (n: number) => unknown } | null | undefined) =>
        usd ? usd.mul(2) : null,
)

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({ usdToPreferred }),
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as never

const account = (name: string, address: string) => ({ name, address }) as never

const main = account('Main', 'ADDR1')
const savings = account('Savings', 'ADDR2')

const points = (...values: (number | null)[]): Point[] =>
    values.map(value => ({
        preferredValue: value === null ? null : new Decimal(value),
    }))

const loadedTotals = (overrides: Record<string, unknown> = {}) => ({
    accountValueTotals: new Map([
        [
            'algorand|ADDR1',
            { fiatValue: new Decimal(30), nativeValue: new Decimal(150) },
        ],
        ['algorand|ADDR2', { fiatValue: null, nativeValue: null }],
    ]),
    portfolioFiatValue: new Decimal(50),
    portfolioNativeValue: new Decimal(250),
    hasFiatTotal: true,
    isPending: false,
    isError: false,
    ...overrides,
})

const loadedHistory = (data: Point[], overrides = {}) => ({
    data,
    isPending: false,
    isPaused: false,
    ...overrides,
})

const render = (accounts = [main, savings], isEnabled = true) =>
    renderHook(() => useWatchPortfolio(accounts, SCOPE, isEnabled))

const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as never

describe('useWatchPortfolio', () => {
    beforeEach(() => {
        state.totals.mockReset()
        state.history.mockReset()
        state.totalsResult = loadedTotals()
        state.historyResult = loadedHistory(points(100, 105))
        state.perAccountHistory.mockReset()
        state.accountHistories = {}
        state.combined = undefined
    })

    it('reports the total in the preferred currency, then each account in order', () => {
        const { result } = render()

        expect(result.current).toMatchObject({
            total: new Decimal(100),
            totalAlgo: new Decimal(250),
            accounts: [
                { name: 'Main', value: new Decimal(60) },
                { name: 'Savings', value: null },
            ],
        })
    })

    it('reads the one-day history of the accounts addresses', () => {
        render()

        expect(state.history).toHaveBeenCalledWith(
            ['ADDR1', 'ADDR2'],
            'one-day',
            SCOPE,
            true,
        )
    })

    it('computes the 24h change from the first and last priced points', () => {
        const { result } = render()

        expect(result.current?.change?.absolute).toEqual(new Decimal(5))
        expect(result.current?.change?.percent).toEqual(new Decimal(5))
    })

    it('ignores points that have no preferred value', () => {
        state.historyResult = loadedHistory(points(null, 100, 105, null))

        const { result } = render()

        expect(result.current?.change?.percent).toEqual(new Decimal(5))
    })

    it('reports a falling value as a negative change', () => {
        state.historyResult = loadedHistory(points(200, 190))

        const { result } = render()

        expect(result.current?.change?.absolute).toEqual(new Decimal(-10))
        expect(result.current?.change?.percent).toEqual(new Decimal(-5))
    })

    // Zero or one point would report a 0% swing that nobody measured.
    it('has no change without two priced points', () => {
        state.historyResult = loadedHistory(points(null, 100))

        const { result } = render()

        expect(result.current).toBeDefined()
        expect(result.current?.change).toBeNull()
    })

    it('has no total where the fiat value is unknown', () => {
        state.totalsResult = loadedTotals({ portfolioFiatValue: null })

        const { result } = render()

        expect(result.current?.total).toBeNull()
        expect(result.current?.totalAlgo).toEqual(new Decimal(250))
    })

    it('has no total on a scope whose value never counts toward the fiat total', () => {
        state.totalsResult = loadedTotals({ hasFiatTotal: false })

        const { result } = render()

        expect(result.current?.total).toBeNull()
    })

    it('has no total while one account is unread or unpriced', () => {
        state.totalsResult = loadedTotals({ isPortfolioFiatValuePartial: true })

        const { result } = render()

        expect(result.current?.total).toBeNull()
    })

    it('does not take an earlier read on another network as a value', () => {
        const accounts = [main, savings]
        const { result, rerender } = renderHook(
            scope => useWatchPortfolio(accounts, scope, true),
            { initialProps: SCOPE },
        )
        state.totalsResult = loadedTotals({
            isError: true,
            portfolioNativeValue: new Decimal(0),
        })

        rerender(TESTNET)

        expect(result.current?.totalAlgo).toBeNull()
    })

    it('leaves out an account with no address on the scope', () => {
        const noAddress = { name: 'Other' } as never

        const { result } = render([main, noAddress])

        expect(result.current?.accounts.map(account => account.name)).toEqual([
            'Main',
        ])
        expect(state.history.mock.calls[0]?.[0]).toEqual(['ADDR1'])
    })

    it('is undefined until the first totals read lands', () => {
        state.totalsResult = loadedTotals({ isPending: true })

        const { result } = render()

        expect(result.current).toBeUndefined()
    })

    // A read that never succeeded sums as zero, which is not a value.
    it('reports an unknown portfolio when the first totals read fails', () => {
        state.totalsResult = loadedTotals({ isError: true })

        const { result } = render()

        expect(result.current).toEqual({
            total: null,
            totalAlgo: null,
            change: null,
            accounts: [
                {
                    name: 'Main',
                    glyph: 'accounts/glyph/algo25-account',
                    value: null,
                    totalAlgo: null,
                    change: null,
                },
                {
                    name: 'Savings',
                    glyph: 'accounts/glyph/algo25-account',
                    value: null,
                    totalAlgo: null,
                    change: null,
                },
            ],
        })
    })

    it("names each account's kind icon, and none for a kind the app draws no icon for", () => {
        const ledger = {
            name: 'Cold',
            address: 'ADDR3',
            kind: 'ledger',
        } as never
        const mystery = {
            name: 'Odd',
            address: 'ADDR4',
            kind: 'mystery',
        } as never

        const { result } = render([main, ledger, mystery])

        expect(result.current?.accounts.map(a => a.glyph)).toEqual([
            'accounts/glyph/algo25-account',
            'accounts/glyph/ledger-account',
            null,
        ])
    })

    it('reports each account in ALGO', () => {
        const { result } = render()

        expect(result.current?.accounts.map(a => a.totalAlgo)).toEqual([
            new Decimal(150),
            null,
        ])
    })

    it('reads one day of history per account', () => {
        render()

        expect(state.perAccountHistory).toHaveBeenCalledWith(
            ['ADDR1', 'ADDR2'],
            'one-day',
            SCOPE,
            true,
        )
    })

    it('computes each account change in the preferred currency', () => {
        state.accountHistories = {
            ADDR1: [
                { usdValue: new Decimal(50) },
                { usdValue: new Decimal(40) },
            ],
        }

        const { result } = render()

        const [mainChange, savingsChange] =
            result.current?.accounts.map(a => a.change) ?? []
        expect(mainChange?.absolute).toEqual(new Decimal(-20))
        expect(mainChange?.percent).toEqual(new Decimal(-20))
        expect(savingsChange).toBeNull()
    })

    it('keeps showing the loaded totals when a later read fails', () => {
        const { result, rerender } = render()
        expect(result.current?.total).toEqual(new Decimal(100))

        state.totalsResult = loadedTotals({ isError: true })
        rerender()

        expect(result.current?.total).toEqual(new Decimal(100))
        expect(result.current?.accounts[0]?.value).toEqual(new Decimal(60))
    })

    // The history is a network read; it must never hold the state back.
    it.each([
        ['pending', { isPending: true }],
        ['paused offline', { isPending: true, isPaused: true }],
        ['failed', { isError: true }],
    ])(
        'shows the totals with no change while the history is %s',
        (_, flags) => {
            state.historyResult = loadedHistory([], flags)

            const { result } = render()

            expect(result.current?.total).toEqual(new Decimal(100))
            expect(result.current?.change).toBeNull()
        },
    )

    it('is undefined and passes the flag through when disabled', () => {
        const { result } = render([main, savings], false)

        expect(result.current).toBeUndefined()
        expect(state.totals).toHaveBeenCalledWith([main, savings], SCOPE, false)
        expect(state.history).toHaveBeenCalledWith(
            ['ADDR1', 'ADDR2'],
            'one-day',
            SCOPE,
            false,
        )
    })

    it('keeps its identity when a fresh but equal accounts array comes in', () => {
        const { result, rerender } = renderHook(
            ({ accounts }) => useWatchPortfolio(accounts, SCOPE, true),
            { initialProps: { accounts: [main, savings] } },
        )
        const first = result.current

        rerender({
            accounts: [account('Main', 'ADDR1'), account('Savings', 'ADDR2')],
        })

        expect(result.current).toBe(first)
    })

    it('follows an account being renamed', () => {
        const { result, rerender } = renderHook(
            ({ accounts }) => useWatchPortfolio(accounts, SCOPE, true),
            { initialProps: { accounts: [main, savings] } },
        )

        rerender({ accounts: [account('Renamed', 'ADDR1'), savings] })

        expect(result.current?.accounts[0]?.name).toBe('Renamed')
    })
})
