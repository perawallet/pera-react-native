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

import { renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'

const SCOPE = { chainId: 'algorand', networkId: 'testnet' }
const SOURCES = [{ address: 'ADDR', scope: SCOPE }]

const mocks = vi.hoisted(() => ({
    account: {
        id: 'account-1',
        chains: { algorand: { address: 'ADDR' } },
    } as unknown,
    totals: {} as Record<string, unknown>,
    rows: [] as unknown[],
    isHoldingsPending: false,
    unreadChainIds: new Set<string>(),
    assets: new Map<string, unknown>(),
    natives: new Map<string, unknown>(),
    usdToPreferred: vi.fn(),
    useAccountValueTotalsQuery: vi.fn(),
    useAccountHoldingSources: vi.fn(),
    useAccountAssetsQuery: vi.fn(),
    useEnsureAccountEnriched: vi.fn(),
    useSyncRefreshAll: vi.fn(),
    refresh: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
    useAccountValueTotalsQuery: mocks.useAccountValueTotalsQuery,
    useAccountHoldingSources: mocks.useAccountHoldingSources,
    useAccountAssetsQuery: mocks.useAccountAssetsQuery,
    useEnsureAccountEnriched: mocks.useEnsureAccountEnriched,
    useUnreadHoldingChainIds: () => mocks.unreadChainIds,
    addressOn: () => 'ADDR',
    assetFromHoldingLiteRow: (row: { assetId: string }) =>
        mocks.assets.get(row.assetId) ?? null,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    findNativeAsset: (chainId: string) => mocks.natives.get(chainId),
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({
        preferredCurrency: 'USD',
        usdToPreferred: mocks.usdToPreferred,
    }),
}))

vi.mock('@hooks/useSyncRefresh', () => ({
    useSyncRefreshAll: mocks.useSyncRefreshAll,
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => SCOPE,
}))

import { usePortfolio } from '../usePortfolio'

const row = (assetId: string, amount: string, usdPrice: string | null) => ({
    assetId,
    address: 'ADDR',
    scope: SCOPE,
    amount: new Decimal(amount),
    usdPrice: usdPrice === null ? null : new Decimal(usdPrice),
})

describe('usePortfolio', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.totals = {
            portfolioFiatValue: new Decimal('12.5'),
            isPortfolioFiatValuePartial: false,
            hasFiatTotal: true,
            isPending: false,
        }
        mocks.rows = []
        mocks.isHoldingsPending = false
        mocks.unreadChainIds = new Set()
        mocks.natives = new Map()
        mocks.assets = new Map<string, unknown>([
            [
                '0',
                {
                    assetId: '0',
                    name: 'Algo',
                    unitName: 'ALGO',
                    decimals: 6,
                    peraMetadata: { logo: 'https://logo.example/algo.png' },
                },
            ],
            [
                '31566704',
                {
                    assetId: '31566704',
                    name: 'USDC',
                    unitName: 'USDC',
                    decimals: 6,
                    peraMetadata: { logoSvg: '<svg/>' },
                },
            ],
        ])
        mocks.usdToPreferred.mockImplementation(
            (value: Decimal | null | undefined) => value ?? null,
        )
        mocks.useAccountValueTotalsQuery.mockImplementation(() => mocks.totals)
        mocks.useAccountHoldingSources.mockReturnValue(SOURCES)
        mocks.useAccountAssetsQuery.mockImplementation(() => ({
            holdings: mocks.rows,
            isPending: mocks.isHoldingsPending,
        }))
        mocks.useSyncRefreshAll.mockReturnValue({
            isRefreshing: false,
            refresh: mocks.refresh,
        })
    })

    it('reads the selected account only', () => {
        renderHook(() => usePortfolio())

        expect(mocks.useAccountValueTotalsQuery).toHaveBeenCalledWith(
            [mocks.account],
            SCOPE,
        )
        expect(mocks.useAccountHoldingSources).toHaveBeenCalledWith(
            mocks.account,
        )
        expect(mocks.useAccountAssetsQuery).toHaveBeenCalledWith(SOURCES, {
            filters: {
                hideNfts: true,
                hideUnapproved: true,
                excludeHidden: true,
            },
        })
    })

    it('maps lite rows to holding rows, keeping Decimal balances in display units', () => {
        mocks.rows = [row('0', '1500000', '0.25'), row('31566704', '0', '1')]

        const { result } = renderHook(() => usePortfolio())

        const [algo, usdc] = result.current.holdings
        expect(algo).toEqual({
            key: 'algorand:0',
            assetId: '0',
            chainId: 'algorand',
            name: 'Algo',
            symbol: 'ALGO',
            logoUri: 'https://logo.example/algo.png',
            logoSvg: undefined,
            balance: new Decimal('1.5'),
            decimals: 6,
            fiatValue: new Decimal('0.375'),
        })
        expect(algo!.balance).toBeInstanceOf(Decimal)
        expect(usdc!.logoSvg).toBe('<svg/>')
        // A known zero balance at a known price is a real zero.
        expect(usdc!.fiatValue).toEqual(new Decimal(0))
    })

    it('gives an unpriced holding no fiat value rather than zero', () => {
        mocks.rows = [row('31566704', '0', null)]

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings[0]!.fiatValue).toBeNull()
    })

    it('gives a zero on a chain no read has vouched for no fiat value', () => {
        mocks.rows = [row('0', '0', '0.25')]
        mocks.unreadChainIds = new Set(['algorand'])

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings[0]!.fiatValue).toBeNull()
    })

    it('leaves out a row whose asset metadata has not synced', () => {
        mocks.rows = [row('999', '5', null)]

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings).toEqual([])
    })

    it("lists each source chain's native coin even when no row was read for it", () => {
        const baseScope = { chainId: 'base', networkId: 'sepolia' }
        mocks.useAccountHoldingSources.mockReturnValue([
            ...SOURCES,
            { address: '0xADDR', scope: baseScope },
        ])
        mocks.natives = new Map<string, unknown>([
            ['algorand', mocks.assets.get('0')],
            [
                'base',
                {
                    assetId: 'eth',
                    name: 'Ether',
                    unitName: 'ETH',
                    decimals: 18,
                },
            ],
        ])
        mocks.rows = [row('0', '1500000', '0.25')]

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings.map(h => h.key)).toEqual([
            'algorand:0',
            'base:eth',
        ])
        const eth = result.current.holdings[1]!
        expect(eth).toEqual(
            expect.objectContaining({
                symbol: 'ETH',
                decimals: 18,
                fiatValue: null,
            }),
        )
        expect(eth.balance).toEqual(new Decimal(0))
    })

    it('adds no native rows while holdings are still loading', () => {
        mocks.natives = new Map<string, unknown>([
            ['algorand', mocks.assets.get('0')],
        ])
        mocks.isHoldingsPending = true

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings).toEqual([])
    })

    it('converts the fiat total into the preferred currency', () => {
        const { result } = renderHook(() => usePortfolio())

        expect(mocks.usdToPreferred).toHaveBeenCalledWith(new Decimal('12.5'))
        expect(result.current.totalFiat).toEqual(new Decimal('12.5'))
        expect(result.current.currency).toBe('USD')
    })

    it('gives a null total when the totals query has no fiat total', () => {
        mocks.totals.portfolioFiatValue = null

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.totalFiat).toBeNull()
    })

    it('gives a null total, not zero, on a network whose value never counts as money', () => {
        mocks.totals.hasFiatTotal = false
        mocks.totals.portfolioFiatValue = new Decimal(0)

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.totalFiat).toBeNull()
        expect(result.current.hasFiatTotal).toBe(false)
    })

    it('keeps priced rows valued on a network whose total never counts, as mobile does', () => {
        mocks.totals.hasFiatTotal = false
        mocks.rows = [row('0', '2000000', '0.25')]

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.holdings[0]!.fiatValue).toEqual(
            new Decimal('0.5'),
        )
    })

    it('gives a null total while the currency rate is unknown', () => {
        mocks.usdToPreferred.mockReturnValue(null)

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.totalFiat).toBeNull()
    })

    it('passes the partial flag through', () => {
        mocks.totals.isPortfolioFiatValuePartial = true

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.isTotalPartial).toBe(true)
    })

    it('is loading while either read is pending', () => {
        mocks.isHoldingsPending = true

        const { result } = renderHook(() => usePortfolio())

        expect(result.current.isLoading).toBe(true)
    })

    it('refreshes every holding source through the sync service', () => {
        const { result } = renderHook(() => usePortfolio())

        expect(mocks.useSyncRefreshAll).toHaveBeenCalledWith([
            { addresses: ['ADDR'], scope: SCOPE },
        ])
        expect(result.current.refetch).toBe(mocks.refresh)
        expect(result.current.isRefreshing).toBe(false)
    })
})
