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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import type { SwapPayHolding } from '@perawallet/wallet-core-swaps'
import {
    useSwapFromAssetSelectionList,
    type UseSwapFromAssetSelectionListResult,
} from '../useSwapFromAssetSelectionList'

const mocks = vi.hoisted(() => ({
    holdings: [] as unknown[],
    sourceChainIds: [] as string[],
    isPending: false,
    accounts: [] as unknown[],
}))

const mockT = vi.hoisted(() => vi.fn((key: string) => key))

vi.mock('@hooks/useLanguage', () => ({
    useLanguage: () => ({ t: mockT }),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-accounts')
    >()),
    useAllAccounts: () => mocks.accounts,
}))

vi.mock('@perawallet/wallet-core-swaps', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-swaps')>()),
    useSwapPayHoldings: () => ({
        holdings: mocks.holdings,
        sourceChainIds: mocks.sourceChainIds,
        isPending: mocks.isPending,
        isError: false,
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    getChainDescriptor: (chainId: string) => ({
        family: chainId === 'algorand' ? 'algorand' : 'evm',
    }),
}))

vi.mock('@modules/chain-ui', () => ({
    chainUiFor: (family: string) => ({
        swapAssetSearchPlaceholder:
            family === 'algorand' ? 'placeholder.algorand' : 'placeholder.evm',
    }),
}))

vi.mock('@perawallet/wallet-core-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-shared')
    >()),
    useDebouncedValue: (value: unknown) => value,
}))

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' } as const

const holding = (
    assetId: string,
    chainId: ChainId = 'algorand',
    name = `Asset ${assetId}`,
    unitName = `A${assetId}`,
    holders: unknown[] = [],
): SwapPayHolding =>
    ({
        assetId,
        asset: { name, unitName },
        scope: { chainId, networkId: 'mainnet' },
        amount: new Decimal(1),
        fiatValue: null,
        holders,
    }) as unknown as SwapPayHolding

const valued = (
    assetId: string,
    amount: number,
    fiatValue: number | null,
    chainId: ChainId = 'algorand',
): SwapPayHolding => ({
    ...holding(assetId, chainId),
    amount: new Decimal(amount),
    fiatValue: fiatValue === null ? null : new Decimal(fiatValue),
})

describe('useSwapFromAssetSelectionList', () => {
    beforeEach(() => {
        mocks.holdings = []
        mocks.sourceChainIds = ['algorand', 'ethereum']
        mocks.isPending = false
        mocks.accounts = []
        mockT.mockClear()
    })

    it('names the one account that holds a row', () => {
        mocks.accounts = [{ id: 'second', name: 'Second', chains: {} }]
        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        const label = result.current.holderLabelOf(
            holding('1', 'algorand', 'Asset 1', 'A1', [
                { accountId: 'second' },
            ]),
        )

        expect(label).toBe('Second')
    })

    it('labels a row several accounts hold as their total', () => {
        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        const label = result.current.holderLabelOf(
            holding('1', 'algorand', 'Asset 1', 'A1', [
                { accountId: 'a' },
                { accountId: 'b' },
                { accountId: 'c' },
            ]),
        )

        expect(label).toBe('swap.asset_selection.total_across_accounts')
        expect(mockT).toHaveBeenCalledWith(
            'swap.asset_selection.total_across_accounts',
            { accounts: 3 },
        )
    })

    it('lists every source chain and names each row on All', () => {
        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        expect(result.current.visibleChainIds).toEqual(['algorand', 'ethereum'])
        expect(result.current.chainOptions).toHaveLength(3)
        expect(result.current.isChainShown).toBe(true)
    })

    it('stops naming rows once a chain is picked, and lists only its holdings', () => {
        mocks.holdings = [holding('1'), holding('native', 'ethereum')]
        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        act(() => result.current.handleSelectChain('ethereum'))

        expect(result.current.visibleChainIds).toEqual(['ethereum'])
        expect(result.current.isChainShown).toBe(false)
        expect(result.current.holdings.map(h => h.assetId)).toEqual(['native'])
    })

    it('has no chips when every account pays from one chain', () => {
        mocks.sourceChainIds = ['algorand']

        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        expect(result.current.chainOptions).toEqual([])
    })

    it('keeps the swap chain first among the chains offered', () => {
        mocks.sourceChainIds = ['ethereum', 'algorand', 'base']

        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        expect(result.current.visibleChainIds).toEqual([
            'algorand',
            'ethereum',
            'base',
        ])
    })

    it('omits the swap chain when no account can pay from it', () => {
        mocks.sourceChainIds = ['ethereum', 'base']

        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )

        expect(result.current.visibleChainIds).toEqual(['ethereum', 'base'])
    })

    it('keeps the chain chips stable across renders', () => {
        const { result, rerender } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )
        const { chainOptions } = result.current

        rerender()

        expect(result.current.chainOptions).toBe(chainOptions)
    })

    it('follows the picked chip with the placeholder of its network', () => {
        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE),
        )
        expect(result.current.searchPlaceholder).toBe(
            'swap.asset_selection.search_placeholder_all',
        )

        act(() => result.current.handleSelectChain('ethereum'))
        expect(result.current.searchPlaceholder).toBe('placeholder.evm')
    })

    it('leaves out the asset the swap receives', () => {
        mocks.holdings = [holding('1'), holding('2'), holding('0')]

        const { result } = renderHook(() =>
            useSwapFromAssetSelectionList(SCOPE, {
                chainId: 'algorand',
                assetId: '2',
            }),
        )

        expect(result.current.holdings.map(h => h.assetId)).toEqual(['1', '0'])
    })

    describe('searching across networks', () => {
        const ETHEREUM_USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'

        const holdingsOnEveryNetwork = () => [
            holding('native', 'ethereum', 'Ether', 'ETH'),
            holding('native', 'base', 'Ether', 'ETH'),
            holding(ETHEREUM_USDC, 'ethereum', 'USD Coin', 'USDC'),
            holding('386195940', 'algorand', 'goETH', 'goETH'),
            holding('31566704', 'algorand', 'USDC', 'USDC'),
        ]

        const foundBy = (
            result: { current: UseSwapFromAssetSelectionListResult },
            term: string,
        ) => {
            act(() => result.current.setSearchFilter(term))
            return result.current.holdings
                .map(h => `${h.scope.chainId}:${h.asset?.unitName}`)
                .sort()
        }

        beforeEach(() => {
            mocks.holdings = holdingsOnEveryNetwork()
            mocks.sourceChainIds = ['algorand', 'ethereum', 'base']
        })

        it('finds EVM assets by symbol on every network', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            expect(foundBy(result, 'eth')).toEqual([
                'algorand:goETH',
                'base:ETH',
                'ethereum:ETH',
            ])
            expect(foundBy(result, ' ETH ')).toEqual([
                'algorand:goETH',
                'base:ETH',
                'ethereum:ETH',
            ])
        })

        it('finds EVM assets by name', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            expect(foundBy(result, 'usd coin')).toEqual(['ethereum:USDC'])
            expect(foundBy(result, 'ether')).toEqual([
                'base:ETH',
                'ethereum:ETH',
            ])
        })

        it('searches only the picked network', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            act(() => result.current.handleSelectChain('base'))

            expect(foundBy(result, 'eth')).toEqual(['base:ETH'])
        })
    })

    describe('zero balances', () => {
        beforeEach(() => {
            mocks.holdings = [valued('1', 3, 3), valued('2', 0, 0)]
        })

        it('hides rows with no balance and offers to show them', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            expect(result.current.holdings.map(h => h.assetId)).toEqual(['1'])
            expect(result.current.zeroBalanceToggleLabel).toBe(
                'swap.asset_selection.show_zero_balance',
            )
        })

        it('shows them after the toggle, which then offers to hide them again', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            act(() => result.current.toggleZeroBalances())

            expect(result.current.holdings.map(h => h.assetId)).toEqual([
                '1',
                '2',
            ])
            expect(result.current.zeroBalanceToggleLabel).toBe(
                'asset_filter.hide_zero_balance',
            )
        })

        it('finds a row with no balance by search, without the toggle', () => {
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            act(() => result.current.setSearchFilter('asset 2'))

            expect(result.current.holdings.map(h => h.assetId)).toEqual(['2'])
            expect(result.current.zeroBalanceToggleLabel).toBeNull()
        })

        it('offers no toggle when every row on the chip has a balance', () => {
            mocks.holdings = [
                valued('1', 3, 3),
                valued('native', 0, 0, 'ethereum'),
            ]
            const { result } = renderHook(() =>
                useSwapFromAssetSelectionList(SCOPE),
            )

            act(() => result.current.handleSelectChain('algorand'))

            expect(result.current.zeroBalanceToggleLabel).toBeNull()
        })
    })
})
