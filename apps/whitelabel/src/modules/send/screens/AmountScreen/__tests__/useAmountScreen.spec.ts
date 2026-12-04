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
import type { HoldingRowModel } from '@modules/portfolio'

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn(), goBack: vi.fn() },
    account: { id: 'account-1', chains: { algorand: { address: 'SENDER' } } },
    useSendFeeQuery: vi.fn(),
    useSpendableBalanceQuery: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
    chainAccountOf: (
        account: typeof mocks.account,
        chainId: keyof typeof mocks.account.chains,
    ) => account.chains[chainId],
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useIsNativeAssetId: () => (assetId?: string) => assetId === '0',
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    useSendFeeQuery: mocks.useSendFeeQuery,
    useSpendableBalanceQuery: mocks.useSpendableBalanceQuery,
}))

import { useSendStore } from '../../../hooks/useSendStore'
import { useAmountScreen } from '../useAmountScreen'

const SCOPE = { chainId: 'algorand', networkId: 'mainnet' }

const holding = (assetId: string): HoldingRowModel => ({
    key: `algorand:${assetId}`,
    assetId,
    chainId: 'algorand',
    name: assetId === '0' ? 'Algo' : 'USDC',
    symbol: assetId === '0' ? 'ALGO' : 'USDC',
    balance: new Decimal(10),
    decimals: 6,
    fiatValue: null,
})

describe('useAmountScreen', () => {
    beforeEach(() => {
        useSendStore.getState().setAsset(holding('0'))
        useSendStore.getState().setRecipient('RECIPIENT')
        mocks.useSendFeeQuery.mockReturnValue({
            maxFeeAmount: new Decimal(1000),
        })
        // Base units; `max` is already net of the fee the input reserved.
        mocks.useSpendableBalanceQuery.mockImplementation(input => ({
            data: input
                ? {
                      balance: new Decimal(10_000_000),
                      max: new Decimal(9_899_000),
                      reserved: new Decimal(100_000),
                  }
                : undefined,
            isPending: false,
        }))
    })

    it('sizes Max on the native coin to the balance net of the fee quote', () => {
        const { result } = renderHook(() => useAmountScreen())

        act(() => result.current.setMax())

        expect(mocks.useSendFeeQuery).toHaveBeenCalledWith({
            scope: SCOPE,
            senderAddress: 'SENDER',
            assetId: '0',
            feePreset: 'normal',
        })
        expect(mocks.useSpendableBalanceQuery).toHaveBeenLastCalledWith({
            account: mocks.account,
            asset: { chainId: 'algorand', assetId: '0' },
            scope: SCOPE,
            fee: new Decimal(1000),
        })
        expect(useSendStore.getState()).toMatchObject({
            amount: new Decimal('9.899'),
            isMax: true,
        })
    })

    it('sizes Max on a token to its full balance, reserving no fee', () => {
        useSendStore.getState().setAsset(holding('31566704'))
        mocks.useSpendableBalanceQuery.mockReturnValue({
            data: {
                balance: new Decimal(5_000_000),
                max: new Decimal(5_000_000),
                reserved: new Decimal(0),
            },
            isPending: false,
        })

        const { result } = renderHook(() => useAmountScreen())
        act(() => result.current.setMax())

        expect(mocks.useSendFeeQuery).toHaveBeenCalledWith(
            expect.objectContaining({ assetId: undefined }),
        )
        expect(mocks.useSpendableBalanceQuery).toHaveBeenLastCalledWith(
            expect.objectContaining({ fee: new Decimal(0) }),
        )
        expect(useSendStore.getState()).toMatchObject({
            amount: new Decimal(5),
            isMax: true,
        })
    })

    it('waits for the fee before it prices the balance or allows Max', () => {
        mocks.useSendFeeQuery.mockReturnValue({ maxFeeAmount: undefined })

        const { result } = renderHook(() => useAmountScreen())
        act(() => result.current.setMax())

        expect(mocks.useSpendableBalanceQuery).toHaveBeenLastCalledWith(
            undefined,
        )
        expect(result.current.isMaxDisabled).toBe(true)
        expect(useSendStore.getState().amount).toBeUndefined()
    })

    it('clears the Max mark when the amount is edited', () => {
        const { result } = renderHook(() => useAmountScreen())

        act(() => result.current.setMax())
        act(() => result.current.setAmount(new Decimal(2)))

        expect(useSendStore.getState().isMax).toBe(false)
    })

    it('flags an amount over the spendable balance as it is typed', () => {
        const { result } = renderHook(() => useAmountScreen())

        act(() => result.current.setAmount(new Decimal('9.899001')))

        expect(result.current.error).toBe('exceedsSpendable')
        act(() => result.current.next())
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })

    it('reports a missing amount only once Continue is pressed', () => {
        const { result } = renderHook(() => useAmountScreen())

        expect(result.current.error).toBeNull()
        act(() => result.current.next())

        expect(result.current.error).toBe('empty')
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })

    it('continues to the review with a valid amount', () => {
        const { result } = renderHook(() => useAmountScreen())

        act(() => result.current.setAmount(new Decimal('1.5')))
        act(() => result.current.next())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Review')
    })
})
