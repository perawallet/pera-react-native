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
    account: { id: 'account-1', chains: { algorand: { address: 'OWN111' } } },
    validateRecipient: vi.fn(),
    readScannedAddress: vi.fn(),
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

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-deeplinks', () => ({
    readScannedAddress: mocks.readScannedAddress,
}))

vi.mock('../../../utils/validateRecipient', () => ({
    validateRecipient: mocks.validateRecipient,
}))

import { useSendStore } from '../../../hooks/useSendStore'
import { useRecipientScreen } from '../useRecipientScreen'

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

describe('useRecipientScreen', () => {
    beforeEach(() => {
        useSendStore.getState().setAsset(ALGO)
        mocks.validateRecipient.mockReturnValue({ address: 'RECIPIENT' })
    })

    it('stores a valid recipient and moves on to the amount', () => {
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.setInput(' recipient '))
        act(() => result.current.next())

        expect(mocks.validateRecipient).toHaveBeenCalledWith(
            'algorand',
            ' recipient ',
            'OWN111',
        )
        expect(useSendStore.getState().recipient).toBe('RECIPIENT')
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Amount')
    })

    it('holds an invalid recipient back with its error', () => {
        mocks.validateRecipient.mockReturnValue({ error: 'self' })
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.setInput('OWN111'))
        act(() => result.current.next())

        expect(result.current.error).toBe('self')
        expect(useSendStore.getState().recipient).toBeNull()
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()

        act(() => result.current.setInput('OTHER'))
        expect(result.current.error).toBeNull()
    })

    it('takes only the address from a scanned payment link and validates it like a typed one', () => {
        mocks.readScannedAddress.mockReturnValue({
            status: 'found',
            address: 'LINKADDR',
        })
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.openScanner())
        act(() => result.current.handleScanned('algorand://LINKADDR?amount=5'))

        expect(mocks.readScannedAddress).toHaveBeenCalledWith(
            'algorand://LINKADDR?amount=5',
            ['algorand'],
        )
        expect(result.current.input).toBe('LINKADDR')
        expect(result.current.isScannerOpen).toBe(false)
        expect(mocks.validateRecipient).toHaveBeenCalledWith(
            'algorand',
            'LINKADDR',
            'OWN111',
        )
        expect(useSendStore.getState().amount).toBeUndefined()
    })

    it('reports a scanned code that holds no address on this chain as invalid', () => {
        mocks.readScannedAddress.mockReturnValue({ status: 'none' })
        mocks.validateRecipient.mockReturnValue({ error: 'invalid' })
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.handleScanned('wc:abc@2'))

        expect(mocks.validateRecipient).toHaveBeenCalledWith(
            'algorand',
            'wc:abc@2',
            'OWN111',
        )
        expect(result.current.error).toBe('invalid')
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })
})
