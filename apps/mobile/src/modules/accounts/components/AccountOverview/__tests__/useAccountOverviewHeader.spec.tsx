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
import { renderHook, act } from '@testing-library/react'
import React from 'react'
import { Decimal } from 'decimal.js'
import { useAccountOverviewHeader } from '../useAccountOverviewHeader'
import {
    accountValueKey,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import { useRemoteConfigStore } from '@perawallet/wallet-core-remote-config'
import { setChainEnabled } from '@test-utils/capability-overrides'
import { findNativeAsset } from '@perawallet/wallet-core-assets'
import {
    registerEthereumChain,
    registerEvmChain,
    restoreAlgorandOnlyChains,
} from '@test-utils/chain-fixtures'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { useAssetListViewStore } from '../../../hooks/useAssetListViewStore'
import {
    AccountOverviewModalContext,
    type UseAccountOverviewModalResult,
} from '../AccountOverviewModalContext'

const mockBalanceSeen = vi.hoisted(() => vi.fn())
vi.mock('@utils/accountFunnel', () => ({
    accountFunnel: { balanceSeen: mockBalanceSeen },
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => {
    const actual =
        await importOriginal<
            typeof import('@perawallet/wallet-core-accounts')
        >()
    return {
        ...actual,
        useAccountSummaryQuery: vi.fn(() => ({
            nativeAmount: new Decimal('100'),
            portfolioNativeValue: new Decimal('100'),
            portfolioUsdValue: new Decimal('200'),
            holdingsCount: 3,
            isComplete: true,
            isPending: false,
            isError: false,
        })),
        useAccountValueTotalsQuery: vi.fn(() => ({
            accountValueTotals: new Map([
                [
                    actual.accountValueKey('algorand', 'test-address'),
                    {
                        nativeValue: new Decimal('1000'),
                        fiatValue: new Decimal('300'),
                        usdChange24h: new Decimal(0),
                        usdValueWithChange24h: new Decimal(0),
                    },
                ],
            ]),
            isPending: false,
        })),
        useAllAccounts: vi.fn(() => [{ address: 'a' }]),
        useCanSignOnAnyChain: vi.fn(() => false),
    }
})

const NO_CHANGE = {
    usdChange24h: new Decimal(0),
    usdValueWithChange24h: new Decimal(0),
}

const mockIsSyncCatchingUp = vi.hoisted(() => vi.fn(() => false))
vi.mock('@perawallet/wallet-core-background', () => ({
    useIsSyncCatchingUp: mockIsSyncCatchingUp,
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: vi.fn(() => ({
        preferredCurrency: 'USD',
        fallbackCurrency: 'USD',
        usdToPreferred: vi.fn((amount: Decimal) => amount),
        nativeUsdPrice: new Decimal(0),
    })),
}))

vi.mock('@perawallet/wallet-core-settings', () => ({
    useSettings: vi.fn(() => ({
        privacyMode: false,
        setPrivacyMode: vi.fn(),
    })),
}))

vi.mock('@hooks/useChartInteraction', () => ({
    useChartInteraction: vi.fn(() => ({
        period: 'one-week' as const,
        setPeriod: vi.fn(),
        selectedPoint: null,
        setSelectedPoint: vi.fn(),
        clearSelection: vi.fn(),
    })),
}))

const mockContextValue: UseAccountOverviewModalResult = {
    account: {
        id: 'test',
        custody: { kind: 'watch' },
        chains: { algorand: { address: 'test-address' } },
    } as WalletAccount,
    openSendFunds: vi.fn(),
    openReceiveFunds: vi.fn(),
    openReceiveFundsOn: vi.fn(),
    openAccountOptions: vi.fn(),
}

const wrapper = ({ children }: { children: React.ReactNode }) => (
    <AccountOverviewModalContext.Provider value={mockContextValue}>
        {children}
    </AccountOverviewModalContext.Provider>
)

const ETH_ADDRESS = `0x${'c'.repeat(40)}`

describe('useAccountOverviewHeader', () => {
    const twoChainAccount = {
        id: 'two-chains',
        custody: { kind: 'watch' },
        chains: {
            algorand: { address: 'test-address' },
            ethereum: { address: ETH_ADDRESS },
        },
    } as WalletAccount

    const mockAccount = {
        id: 'test',
        custody: { kind: 'watch' },
        chains: { algorand: { address: 'test-address' } },
    } as WalletAccount

    beforeEach(async () => {
        vi.clearAllMocks()
        useRemoteConfigStore.getState().resetState()
        // Tests below override these; put the funded defaults back each time.
        const { useAccountSummaryQuery, useAccountValueTotalsQuery } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountSummaryQuery).mockReturnValue({
            nativeAmount: new Decimal('100'),
            portfolioNativeValue: new Decimal('100'),
            portfolioUsdValue: new Decimal('200'),
            holdingsCount: 3,
            isComplete: true,
            isPending: false,
            isError: false,
            isPaused: false,
        })
        vi.mocked(useAccountValueTotalsQuery).mockReturnValue({
            accountValueTotals: new Map([
                [
                    accountValueKey('algorand', 'test-address'),
                    {
                        nativeValue: new Decimal('1000'),
                        fiatValue: new Decimal('300'),
                        usdChange24h: new Decimal(0),
                        usdValueWithChange24h: new Decimal(0),
                    },
                ],
            ]),
            isPending: false,
        } as unknown as ReturnType<typeof useAccountValueTotalsQuery>)
    })

    afterEach(() => {
        act(() => useNetworkStore.getState().setMode('live'))
        useAssetListViewStore.setState({ selectedChainId: null })
    })

    type Totals = {
        nativeValue: Decimal
        fiatValue: Decimal
        usdChange24h?: Decimal
        usdValueWithChange24h?: Decimal
    }
    const twoChainTotals = async (algo: Totals, eth: Totals) => {
        const { useAccountValueTotalsQuery } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountValueTotalsQuery).mockReturnValue({
            accountValueTotals: new Map([
                [
                    accountValueKey('algorand', 'test-address'),
                    { ...NO_CHANGE, ...algo },
                ],
                [
                    accountValueKey('ethereum', ETH_ADDRESS),
                    { ...NO_CHANGE, ...eth },
                ],
            ]),
            isPending: false,
        } as unknown as ReturnType<typeof useAccountValueTotalsQuery>)
    }

    it("shows balances while the account's own chain is available", () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.availability.isAvailable).toBe(true)
    })

    it('follows the 24 hour change when the chart is hidden', () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.trendPeriod).toBe('one-day')
    })

    it("follows the chart's period while the chart is shown", () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, true),
            { wrapper },
        )

        expect(result.current.trendPeriod).toBe('one-week')
    })

    it("charts the account's own chain when it is on no other", () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.chartSources).toEqual([
            {
                address: 'test-address',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
            },
        ])
        expect(result.current.currencyScope).toEqual({
            chainId: 'algorand',
            networkId: 'mainnet',
        })
    })

    it('charts an account on Ethereum alone', () => {
        registerEthereumChain()
        const ethAccount = {
            id: 'eth',
            custody: { kind: 'watch' },
            chains: { ethereum: { address: `0x${'e'.repeat(40)}` } },
        } as WalletAccount

        const { result } = renderHook(
            () => useAccountOverviewHeader(ethAccount, false),
            { wrapper },
        )

        expect(result.current.chartSources).toEqual([
            {
                address: `0x${'e'.repeat(40)}`,
                scope: expect.objectContaining({ chainId: 'ethereum' }),
            },
        ])
    })

    it("shows an Ethereum account's balance in ETH under its chain's name", () => {
        registerEthereumChain()
        const ethAccount = {
            id: 'eth',
            custody: { kind: 'watch' },
            chains: { ethereum: { address: `0x${'b'.repeat(40)}` } },
        } as WalletAccount

        const { result } = renderHook(
            () => useAccountOverviewHeader(ethAccount, false),
            { wrapper },
        )

        expect(result.current.availability).toMatchObject({
            isAvailable: true,
            nativeAsset: { assetId: 'native', unitName: 'ETH' },
        })
        expect(result.current.chainName).toBe('Ethereum')
    })

    it('shows the notice when this build has no native asset for the chain', () => {
        vi.mocked(findNativeAsset).mockReturnValue(undefined)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.availability).toEqual({ isAvailable: false })
        vi.mocked(findNativeAsset).mockReset()
    })

    it("keeps balances and actions while the chain's kill switch is on, as it only turns off the Pera backend", () => {
        act(() => setChainEnabled('algorand', false))

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.availability).toMatchObject({
            isAvailable: true,
        })
        expect(result.current.chainName).toBe('Algorand')
    })

    it('returns canSign true when the account signs on any chain it holds', async () => {
        const { useCanSignOnAnyChain } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useCanSignOnAnyChain).mockReturnValue(true)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.canSign).toBe(true)
    })

    it('returns canSign false when the account signs on no chain', async () => {
        const { useCanSignOnAnyChain } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useCanSignOnAnyChain).mockReturnValue(false)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.canSign).toBe(false)
    })

    describe('reporting that the wallet holds money', () => {
        const render = async (canSign: boolean, algo: string, eth: string) => {
            registerEthereumChain()
            const { useCanSignOnAnyChain } =
                await import('@perawallet/wallet-core-accounts')
            vi.mocked(useCanSignOnAnyChain).mockReturnValue(canSign)
            await twoChainTotals(
                { nativeValue: new Decimal(algo), fiatValue: new Decimal(0) },
                { nativeValue: new Decimal(eth), fiatValue: new Decimal(0) },
            )
            renderHook(() => useAccountOverviewHeader(twoChainAccount, false), {
                wrapper,
            })
        }

        it('names the chain that holds a balance', async () => {
            await render(true, '0', '1.5')

            expect(mockBalanceSeen.mock.calls).toEqual([['ethereum']])
        })

        it('says nothing for coins on a test network', async () => {
            act(() => useNetworkStore.getState().setMode('developer'))

            await render(true, '5', '1.5')

            expect(mockBalanceSeen).not.toHaveBeenCalled()
        })

        it('says nothing while every balance is zero', async () => {
            await render(true, '0', '0')

            expect(mockBalanceSeen).not.toHaveBeenCalled()
        })

        it('says nothing for an account that cannot sign', async () => {
            await render(false, '5', '1.5')

            expect(mockBalanceSeen).not.toHaveBeenCalled()
        })
    })

    it("shows the account's fiat total across its chains", async () => {
        const { useAccountValueTotalsQuery } =
            await import('@perawallet/wallet-core-accounts')

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.portfolioPreferredValue?.toString()).toBe('300')
        expect(result.current.hasFiatTotal).toBe(true)
        expect(vi.mocked(useAccountValueTotalsQuery)).toHaveBeenCalledWith(
            [mockAccount],
            { chainId: 'algorand', networkId: 'mainnet' },
            true,
        )
    })

    it('ends the chart on the fiat total once it has settled', () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.chartEndValue?.toString()).toBe('300')
    })

    it('does not end the chart on a total that is still loading', async () => {
        const { useAccountValueTotalsQuery } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountValueTotalsQuery).mockReturnValue({
            accountValueTotals: new Map(),
            isPending: true,
        } as unknown as ReturnType<typeof useAccountValueTotalsQuery>)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.chartEndValue).toBeNull()
    })

    it('has no fiat total when every chain the account is on is a test network', () => {
        registerEthereumChain()
        act(() => useNetworkStore.getState().setMode('developer'))

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.hasFiatTotal).toBe(false)
        // No fiat total, but the chart still plots what the account holds.
        expect(
            result.current.chartSources.map(({ scope }) => scope.chainId),
        ).toEqual(['algorand', 'ethereum'])
    })

    it('has no fiat total for an Algorand-only build on a test network', () => {
        restoreAlgorandOnlyChains()
        act(() => useNetworkStore.getState().setMode('developer'))

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.hasFiatTotal).toBe(false)
        expect(
            result.current.chartSources.map(({ scope }) => scope.chainId),
        ).toEqual(['algorand'])
    })

    it("sums the counted chains' 24h price move while the chart is hidden, and leaves it to the history while shown", async () => {
        registerEthereumChain()
        await twoChainTotals(
            {
                nativeValue: new Decimal('1000'),
                fiatValue: new Decimal('300'),
                usdChange24h: new Decimal('-10'),
                usdValueWithChange24h: new Decimal('300'),
            },
            {
                nativeValue: new Decimal('1.5'),
                fiatValue: new Decimal('3000'),
                usdChange24h: new Decimal('110'),
                usdValueWithChange24h: new Decimal('2000'),
            },
        )

        const hidden = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )
        // +$100 on $2300 now: $2200 a day ago.
        expect(hidden.result.current.priceChange).toEqual({
            absolute: new Decimal(100),
            percentage: new Decimal(100).div(2200).times(100),
        })

        const shown = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, true),
            { wrapper },
        )
        expect(shown.result.current.priceChange).toBeUndefined()
    })

    it("counts a switched-off chain's synced value in the total, as its RPC balance keeps syncing", async () => {
        registerEthereumChain()
        await twoChainTotals(
            { nativeValue: new Decimal('1000'), fiatValue: new Decimal('300') },
            { nativeValue: new Decimal('1.5'), fiatValue: new Decimal('3000') },
        )
        act(() => setChainEnabled('ethereum', false))

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.portfolioPreferredValue?.toString()).toBe('3300')
        expect(
            result.current.chartSources.map(({ scope }) => scope.chainId),
        ).toEqual(['algorand', 'ethereum'])
    })

    it('sums every listed chain into one fiat total', async () => {
        registerEthereumChain()
        await twoChainTotals(
            { nativeValue: new Decimal('1000'), fiatValue: new Decimal('300') },
            { nativeValue: new Decimal('1.5'), fiatValue: new Decimal('3000') },
        )

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.portfolioPreferredValue?.toString()).toBe('3300')
    })

    describe('with the account on Ethereum and Base at one address', () => {
        const threeChainAccount = {
            id: 'three-chains',
            custody: { kind: 'watch' },
            chains: {
                algorand: { address: 'test-address' },
                ethereum: { address: ETH_ADDRESS },
                base: { address: ETH_ADDRESS },
            },
        } as WalletAccount

        const threeChainTotals = async (base: Decimal) => {
            const { useAccountValueTotalsQuery } =
                await import('@perawallet/wallet-core-accounts')
            const entry = (fiat: Decimal) => ({
                ...NO_CHANGE,
                nativeValue: fiat,
                fiatValue: fiat,
            })
            vi.mocked(useAccountValueTotalsQuery).mockReturnValue({
                accountValueTotals: new Map([
                    [
                        accountValueKey('algorand', 'test-address'),
                        entry(new Decimal('0.015367')),
                    ],
                    [
                        accountValueKey('ethereum', ETH_ADDRESS),
                        entry(new Decimal('3.14')),
                    ],
                    [accountValueKey('base', ETH_ADDRESS), entry(base)],
                ]),
                isPending: false,
            } as unknown as ReturnType<typeof useAccountValueTotalsQuery>)
        }

        const totalOf = () =>
            renderHook(
                () => useAccountOverviewHeader(threeChainAccount, false),
                {
                    wrapper,
                },
            ).result.current.portfolioPreferredValue?.toString()

        beforeEach(() => {
            registerEthereumChain()
            registerEvmChain('base')
        })

        it('totals every network whatever chip the asset list is on', async () => {
            await threeChainTotals(new Decimal(0))

            expect(totalOf()).toBe('3.155367')

            useAssetListViewStore.setState({ selectedChainId: 'ethereum' })
            expect(totalOf()).toBe('3.155367')
        })

        it('counts value held only on Base once', async () => {
            await threeChainTotals(new Decimal(2))

            expect(totalOf()).toBe('5.155367')
        })
    })

    it('sums unrounded chain values, so sub-cent parts still add up to the total', async () => {
        registerEthereumChain()
        await twoChainTotals(
            { nativeValue: new Decimal('1'), fiatValue: new Decimal('0.006') },
            { nativeValue: new Decimal('1'), fiatValue: new Decimal('0.006') },
        )

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.portfolioPreferredValue?.toString()).toBe('0.012')
    })

    it('shows the balance, not "get started", for a lone account holding value only on another chain', async () => {
        registerEthereumChain()
        const { useAccountSummaryQuery } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountSummaryQuery).mockReturnValue({
            nativeAmount: new Decimal('0'),
            portfolioNativeValue: new Decimal('0'),
            portfolioUsdValue: new Decimal('0'),
            holdingsCount: 0,
            isComplete: true,
            isPending: false,
            isError: false,
            isPaused: false,
        })
        await twoChainTotals(
            { nativeValue: new Decimal('0'), fiatValue: new Decimal('0') },
            { nativeValue: new Decimal('1.5'), fiatValue: new Decimal('3000') },
        )

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.hasBalance).toBe(true)
    })

    it('charts every chain the total counts once the account spans a second chain', () => {
        registerEthereumChain()

        const { result } = renderHook(
            () => useAccountOverviewHeader(twoChainAccount, false),
            { wrapper },
        )

        expect(result.current.hasFiatTotal).toBe(true)
        expect(result.current.chartSources).toEqual([
            {
                address: 'test-address',
                scope: { chainId: 'algorand', networkId: 'mainnet' },
            },
            {
                address: ETH_ADDRESS,
                scope: expect.objectContaining({ chainId: 'ethereum' }),
            },
        ])
    })

    it('determines hasBalance correctly when balance is greater than zero', () => {
        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.hasBalance).toBe(true)
    })

    it('hasBalance is false for a lone account with 0 native balance (shows "get started")', async () => {
        const { useAccountSummaryQuery, useAllAccounts } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountSummaryQuery).mockReturnValue({
            nativeAmount: new Decimal('0'),
            portfolioNativeValue: new Decimal('0'),
            portfolioUsdValue: new Decimal('0'),
            holdingsCount: 1,
            isComplete: true,
            isPending: false,
            isError: false,
            isPaused: false,
        })
        vi.mocked(useAllAccounts).mockReturnValue([
            { address: 'a' },
        ] as unknown as ReturnType<typeof useAllAccounts>)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.hasBalance).toBe(false)
    })

    it('shows the balance, not "get started", for a lone account whose balance couldn\'t be read', async () => {
        const {
            useAccountSummaryQuery,
            useAccountValueTotalsQuery,
            useAllAccounts,
        } = await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountSummaryQuery).mockReturnValue({
            nativeAmount: new Decimal('0'),
            portfolioNativeValue: new Decimal('0'),
            portfolioUsdValue: new Decimal('0'),
            holdingsCount: 1,
            isComplete: true,
            isPending: false,
            isError: false,
            isPaused: false,
        })
        vi.mocked(useAllAccounts).mockReturnValue([
            { address: 'a' },
        ] as unknown as ReturnType<typeof useAllAccounts>)
        vi.mocked(useAccountValueTotalsQuery).mockReturnValue({
            accountValueTotals: new Map([
                [
                    accountValueKey('algorand', 'test-address'),
                    { ...NO_CHANGE, nativeValue: null, fiatValue: null },
                ],
            ]),
            isPending: false,
        } as unknown as ReturnType<typeof useAccountValueTotalsQuery>)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.hasBalance).toBe(true)
        expect(result.current.portfolioPreferredValue).toBeNull()
    })

    it('hasBalance is true for a 0-ALGO account in a multi-account wallet', async () => {
        const { useAccountSummaryQuery, useAllAccounts } =
            await import('@perawallet/wallet-core-accounts')
        vi.mocked(useAccountSummaryQuery).mockReturnValue({
            nativeAmount: new Decimal('0'),
            portfolioNativeValue: new Decimal('0'),
            portfolioUsdValue: new Decimal('0'),
            holdingsCount: 1,
            isComplete: true,
            isPending: false,
            isError: false,
            isPaused: false,
        })
        vi.mocked(useAllAccounts).mockReturnValue([
            { address: 'a' },
            { address: 'b' },
        ] as unknown as ReturnType<typeof useAllAccounts>)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.hasBalance).toBe(true)
    })

    it('reports the balance as still settling while a chain waits for its first read since launch', () => {
        mockIsSyncCatchingUp.mockReturnValueOnce(true)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        expect(result.current.isBalanceComplete).toBe(false)
    })

    it('toggles privacy mode when togglePrivacyMode is called', async () => {
        const setPrivacyMode = vi.fn()
        const { useSettings } = await import('@perawallet/wallet-core-settings')
        vi.mocked(useSettings).mockReturnValue({
            privacyMode: false,
            setPrivacyMode,
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } as any)

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        act(() => {
            result.current.togglePrivacyMode()
        })

        expect(setPrivacyMode).toHaveBeenCalledWith(true)
    })

    // The scroll/pager lock used to hang off this callback; it now lives in the
    // chart's native gesture, so selection must only move the displayed point.
    it('records the selected chart point', async () => {
        const setSelectedPoint = vi.fn()
        const { useChartInteraction } =
            await import('@hooks/useChartInteraction')
        vi.mocked(useChartInteraction).mockReturnValue({
            period: 'one-week' as const,
            setPeriod: vi.fn(),
            selectedPoint: null,
            setSelectedPoint,
            clearSelection: vi.fn(),
        })

        const { result } = renderHook(
            () => useAccountOverviewHeader(mockAccount, false),
            { wrapper },
        )

        const mockPoint = {
            datetime: new Date(),
            nativeValue: new Decimal('100'),
            preferredValue: new Decimal('200'),
        }

        act(() => {
            result.current.handleChartSelectionChange(mockPoint)
        })
        expect(setSelectedPoint).toHaveBeenCalledWith(mockPoint)

        act(() => {
            result.current.handleChartSelectionChange(null)
        })
        expect(setSelectedPoint).toHaveBeenCalledWith(null)
    })
})
