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
    isFocused: true,
    account: {
        id: 'account-1',
        chains: {
            algorand: { address: 'SENDER' },
            ethereum: { address: '0xSENDER' },
        },
    },
    hasSendFlowAdapter: true,
    refreshFee: vi.fn(),
    useSendFeeQuery: vi.fn(),
    useSpendableBalanceQuery: vi.fn(),
    useRecipientWarningQuery: vi.fn(),
    safety: { isConfirmBlocked: false } as Record<string, unknown>,
    useRecipientSafety: vi.fn(),
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
    useIsFocused: () => mocks.isFocused,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
    chainAccountOf: (
        account: typeof mocks.account,
        chainId: keyof typeof mocks.account.chains,
    ) => account.chains[chainId],
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    useIsNativeAssetId: () => (assetId?: string) =>
        assetId === '0' || assetId === 'eth',
    useNativeAsset: (scope: { chainId: string }) =>
        scope.chainId === 'ethereum'
            ? { assetId: 'eth', decimals: 18, unitName: 'ETH' }
            : { assetId: '0', decimals: 6, unitName: 'ALGO' },
    useSingleAssetDetailsQuery: (assetId: string) => ({
        data: { assetId, decimals: assetId === 'eth' ? 18 : 6 },
    }),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-transactions', () => ({
    sendFlowChainAdapters: { has: () => mocks.hasSendFlowAdapter },
    useSendFeeQuery: mocks.useSendFeeQuery,
    useSpendableBalanceQuery: mocks.useSpendableBalanceQuery,
    useRecipientWarningQuery: mocks.useRecipientWarningQuery,
}))

vi.mock('../../../hooks/useRecipientSafety', () => ({
    useRecipientSafety: mocks.useRecipientSafety,
}))

import { useSendStore } from '../../../hooks/useSendStore'
import { useReviewScreen } from '../useReviewScreen'

const ALGO: HoldingRowModel = {
    key: 'algorand:0',
    assetId: '0',
    chainId: 'algorand',
    name: 'Algo',
    symbol: 'ALGO',
    balance: new Decimal(10),
    decimals: 6,
    fiatValue: null,
}

const ETH: HoldingRowModel = {
    key: 'ethereum:eth',
    assetId: 'eth',
    chainId: 'ethereum',
    name: 'Ether',
    symbol: 'ETH',
    balance: new Decimal(1),
    decimals: 18,
    fiatValue: null,
}

const WARNING = {
    title: { key: 'send_funds.confirmation.recipient_below_mbr.title' },
    body: [
        {
            key: 'send_funds.confirmation.recipient_below_mbr.body',
            params: { min: '0.1' },
        },
    ],
}

describe('useReviewScreen', () => {
    beforeEach(() => {
        mocks.isFocused = true
        mocks.hasSendFlowAdapter = true
        mocks.safety = { isConfirmBlocked: false }
        mocks.useRecipientSafety.mockImplementation(() => mocks.safety)
        useSendStore.getState().setAsset(ALGO)
        useSendStore.getState().setRecipient('RECIPIENT')
        useSendStore.getState().setAmount(new Decimal('1.5'))
        mocks.useSendFeeQuery.mockReturnValue({
            feeAmount: new Decimal(1000),
            maxFeeAmount: new Decimal(1000),
            isError: false,
            refresh: mocks.refreshFee,
        })
        mocks.useSpendableBalanceQuery.mockReturnValue({
            data: undefined,
            isPending: false,
        })
        mocks.useRecipientWarningQuery.mockReturnValue({
            data: undefined,
            isPending: false,
        })
    })

    it('prices the exact amount and its fee in display units', () => {
        const { result } = renderHook(() => useReviewScreen())

        expect(mocks.useSendFeeQuery).toHaveBeenCalledWith(
            expect.objectContaining({
                assetId: '0',
                recipient: 'RECIPIENT',
                amount: new Decimal(1_500_000),
                feePreset: 'normal',
                isLive: true,
            }),
        )
        expect(result.current.fee).toEqual(new Decimal('0.001'))
        expect(result.current.total).toEqual(new Decimal('1.501'))
    })

    it('submits once for two confirms in the same tick', () => {
        const { result } = renderHook(() => useReviewScreen())

        act(() => {
            result.current.confirm()
            result.current.confirm()
        })

        expect(mocks.navigation.navigate).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Result')
        expect(result.current.isSubmitting).toBe(true)
        expect(useSendStore.getState().confirmedMaxFee).toEqual(
            new Decimal(1000),
        )
    })

    it('holds Confirm while the recipient check is pending', () => {
        mocks.useRecipientWarningQuery.mockReturnValue({
            data: undefined,
            isPending: true,
        })
        const { result } = renderHook(() => useReviewScreen())

        act(() => result.current.confirm())

        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })

    it('shows a warning the node would reject and blocks Confirm on it', () => {
        mocks.useRecipientWarningQuery.mockReturnValue({
            data: WARNING,
            isPending: false,
        })
        const { result } = renderHook(() => useReviewScreen())

        expect(result.current.warnings).toEqual([WARNING])
        expect(result.current.isReady).toBe(false)
        act(() => result.current.confirm())

        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
        expect(result.current).not.toHaveProperty('sendAnyway')
    })

    it('screens the recipient and holds Confirm on a look-alike until it is acknowledged', () => {
        mocks.safety = { isConfirmBlocked: true }
        const { result, rerender } = renderHook(() => useReviewScreen())

        expect(mocks.useRecipientSafety).toHaveBeenCalledWith({
            recipient: 'RECIPIENT',
            senderAddress: 'SENDER',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
        })
        act(() => result.current.confirm())
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()

        mocks.safety = { isConfirmBlocked: false }
        rerender()
        act(() => result.current.confirm())
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Result')
    })

    it('re-prices and re-arms Confirm when the screen regains focus', () => {
        const { result, rerender } = renderHook(() => useReviewScreen())
        act(() => result.current.confirm())

        mocks.isFocused = false
        rerender()
        expect(mocks.refreshFee).not.toHaveBeenCalled()
        mocks.isFocused = true
        rerender()

        expect(mocks.refreshFee).toHaveBeenCalledTimes(1)
        expect(result.current.isSubmitting).toBe(false)
        act(() => result.current.confirm())
        expect(mocks.navigation.navigate).toHaveBeenCalledTimes(2)
    })

    describe('a Max send of the native coin on a gas-priced chain', () => {
        const WEI = new Decimal('1e18')
        const MAX_FEE = new Decimal('21000000000000')

        beforeEach(() => {
            mocks.hasSendFlowAdapter = false
            useSendStore.getState().setAsset(ETH)
            useSendStore.getState().setRecipient('0xRECIPIENT')
            useSendStore.getState().setMax(new Decimal('0.9'))
            mocks.useSendFeeQuery.mockReturnValue({
                feeAmount: new Decimal('15000000000000'),
                maxFeeAmount: MAX_FEE,
                isError: false,
                refresh: mocks.refreshFee,
            })
            mocks.useSpendableBalanceQuery.mockReturnValue({
                data: { balance: WEI, max: WEI, reserved: new Decimal(0) },
                isPending: false,
            })
        })

        it('re-sizes the amount to the balance less the max fee', () => {
            const { result } = renderHook(() => useReviewScreen())

            expect(result.current.amount).toEqual(new Decimal('0.999979'))
            act(() => result.current.confirm())

            expect(useSendStore.getState()).toMatchObject({
                amount: new Decimal('0.999979'),
                confirmedMaxFee: MAX_FEE,
            })
        })

        it('blocks a Max that leaves nothing after the fee', () => {
            mocks.useSpendableBalanceQuery.mockReturnValue({
                data: {
                    balance: MAX_FEE,
                    max: MAX_FEE,
                    reserved: new Decimal(0),
                },
                isPending: false,
            })
            const { result } = renderHook(() => useReviewScreen())

            act(() => result.current.confirm())

            expect(result.current.hasFeeShortfall).toBe(true)
            expect(mocks.navigation.navigate).not.toHaveBeenCalled()
        })
    })
})
