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

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' }

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn(), goBack: vi.fn() },
    account: { id: 'account-1', chains: { algorand: { address: 'ALGOADDR' } } },
    useSyncRefresh: vi.fn(),
    refresh: vi.fn(),
    asset: { assetId: '0', name: 'Algo', unitName: 'ALGO', decimals: 6 },
    holding: null as unknown,
    activity: { rows: [], feeds: [] },
    useActivity: vi.fn(),
    useAccountAssetBalanceQuery: vi.fn(),
    useSingleAssetDetailsQuery: vi.fn(),
    usdToPreferred: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    chainAccountOf: (
        account: typeof mocks.account,
        chainId: keyof typeof mocks.account.chains,
    ) => account.chains[chainId],
    useSelectedAccount: () => mocks.account,
    useAccountAssetBalanceQuery: mocks.useAccountAssetBalanceQuery,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useSingleAssetDetailsQuery: mocks.useSingleAssetDetailsQuery,
}))

vi.mock('@perawallet/wallet-core-currencies', () => ({
    useCurrency: () => ({
        preferredCurrency: 'EUR',
        usdToPreferred: mocks.usdToPreferred,
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: () => SCOPE,
}))

vi.mock('@hooks/useSyncRefresh', () => ({
    useSyncRefresh: mocks.useSyncRefresh,
}))

vi.mock('@modules/activity', () => ({
    useActivity: mocks.useActivity,
}))

import { useSendStore } from '@modules/send'
import { useAssetDetailScreen } from '../useAssetDetailScreen'

describe('useAssetDetailScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.useActivity.mockReturnValue(mocks.activity)
        mocks.useSyncRefresh.mockReturnValue({
            isRefreshing: false,
            refresh: mocks.refresh,
        })
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: mocks.asset,
            isPending: false,
        })
        mocks.useAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal('12.5'), fiatValue: null },
            isPending: false,
        })
        mocks.usdToPreferred.mockImplementation((usd: Decimal) => usd.mul(2))
    })

    it("reads the asset, the account's balance of it and its activity", () => {
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        expect(mocks.useSingleAssetDetailsQuery).toHaveBeenCalledWith(
            '0',
            SCOPE,
        )
        expect(mocks.useAccountAssetBalanceQuery).toHaveBeenCalledWith(
            mocks.account,
            '0',
            SCOPE,
        )
        expect(mocks.useActivity).toHaveBeenCalledWith({
            assetId: '0',
            chainId: 'algorand',
        })
        expect(result.current.asset).toBe(mocks.asset)
        expect(result.current.balance).toEqual(new Decimal('12.5'))
        expect(result.current.activity).toBe(mocks.activity)
        expect(result.current.currency).toBe('EUR')
    })

    it('has no fiat value without a price', () => {
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        expect(result.current.fiatValue).toBeNull()
        expect(mocks.usdToPreferred).not.toHaveBeenCalled()
    })

    it('values a priced holding in the preferred currency', () => {
        mocks.useAccountAssetBalanceQuery.mockReturnValue({
            data: { amount: new Decimal('12.5'), fiatValue: new Decimal(25) },
            isPending: false,
        })

        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        expect(result.current.fiatValue).toEqual(new Decimal(50))
    })

    it('reads a zero balance and no asset before either loads', () => {
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: undefined,
            isPending: true,
        })
        mocks.useAccountAssetBalanceQuery.mockReturnValue({
            data: null,
            isPending: true,
        })

        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        expect(result.current.asset).toBeNull()
        expect(result.current.balance).toEqual(new Decimal(0))
        expect(result.current.fiatValue).toBeNull()
        expect(result.current.isLoading).toBe(true)
    })

    it("opens a row's transaction in the asset's history", () => {
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        act(() =>
            result.current.openTransaction({
                chainId: 'algorand',
                txId: 'TX1',
            } as never),
        )

        expect(mocks.navigation.navigate).toHaveBeenCalledWith(
            'TransactionDetail',
            { chainId: 'algorand', txId: 'TX1', assetId: '0' },
        )
    })

    it('sends this asset from the recipient step', () => {
        useSendStore.getState().setRecipient('LEFTOVER')
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        act(() => result.current.goToSend())

        expect(useSendStore.getState()).toMatchObject({
            asset: {
                key: 'algorand:0',
                assetId: '0',
                chainId: 'algorand',
                name: 'Algo',
                symbol: 'ALGO',
                balance: new Decimal('12.5'),
                decimals: 6,
                fiatValue: null,
            },
            origin: 'asset',
            recipient: null,
        })
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Send', {
            screen: 'Recipient',
        })
    })

    it('picks the asset first when its details have not loaded', () => {
        mocks.useSingleAssetDetailsQuery.mockReturnValue({
            data: undefined,
            isPending: true,
        })
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        act(() => result.current.goToSend())

        expect(useSendStore.getState().asset).toBeNull()
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Send', {
            screen: 'SelectAsset',
        })
    })

    it("receives on the asset's chain", () => {
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        act(() => result.current.goToReceive())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Receive', {
            chainId: 'algorand',
        })
    })

    it("pulls fresh state for the account's address on the asset's chain", () => {
        const { result } = renderHook(() =>
            useAssetDetailScreen('0', 'algorand'),
        )

        act(() => result.current.refresh())

        expect(mocks.useSyncRefresh).toHaveBeenCalledWith({
            addresses: ['ALGOADDR'],
            scope: SCOPE,
        })
        expect(mocks.refresh).toHaveBeenCalledTimes(1)
    })
})
