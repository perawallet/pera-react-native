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
import * as Clipboard from 'expo-clipboard'
import type { HoldingRowModel } from '@modules/portfolio'

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn(), goBack: vi.fn() },
    account: { id: 'account-1', chains: { algorand: { address: 'OWN111' } } },
    validateRecipient: vi.fn(),
    readScannedAddress: vi.fn(),
    screenRecipient: vi.fn(),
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

vi.mock('@hooks/useHomeChainScope', () => ({
    useHomeChainScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-deeplinks', () => ({
    readScannedAddress: mocks.readScannedAddress,
}))

vi.mock('../../../utils/validateRecipient', () => ({
    validateRecipient: mocks.validateRecipient,
}))

vi.mock('../../../hooks/useRecipientPoisoningGate', () => ({
    useRecipientPoisoningGate: () => ({
        screenRecipient: mocks.screenRecipient,
        isScreeningRecipient: false,
        review: null,
        decide: vi.fn(),
    }),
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

const MNEMONIC_BACKUP = JSON.stringify({
    version: '1.0',
    mnemonic: 'abandon abandon abandon abandon',
})

describe('useRecipientScreen', () => {
    beforeEach(() => {
        useSendStore.getState().setAsset(ALGO)
        mocks.validateRecipient.mockReturnValue({ address: 'RECIPIENT' })
        mocks.screenRecipient.mockResolvedValue(true)
    })

    it('screens a valid recipient, then stores it and moves on to the amount', async () => {
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.setInput(' recipient '))
        await act(() => result.current.next())

        expect(mocks.validateRecipient).toHaveBeenCalledWith(
            'algorand',
            ' recipient ',
            'OWN111',
        )
        expect(mocks.screenRecipient).toHaveBeenCalledWith('RECIPIENT')
        expect(useSendStore.getState().recipient).toBe('RECIPIENT')
        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Amount')
    })

    it('stays put when the user backs out of a poisoning warning', async () => {
        mocks.screenRecipient.mockResolvedValue(false)
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.setInput('RECIPIENT'))
        await act(() => result.current.next())

        expect(useSendStore.getState().recipient).toBeNull()
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })

    it('screens once for a second Continue while the first is pending', async () => {
        let approve: (isApproved: boolean) => void = () => {}
        mocks.screenRecipient.mockReturnValue(
            new Promise<boolean>(resolve => {
                approve = resolve
            }),
        )
        const { result } = renderHook(() => useRecipientScreen())
        act(() => result.current.setInput('RECIPIENT'))

        await act(async () => {
            const first = result.current.next()
            void result.current.next()
            approve(true)
            await first
        })

        expect(mocks.screenRecipient).toHaveBeenCalledTimes(1)
        expect(mocks.navigation.navigate).toHaveBeenCalledTimes(1)
    })

    it('holds an invalid recipient back with its error', async () => {
        mocks.validateRecipient.mockReturnValue({ error: 'self' })
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.setInput('OWN111'))
        await act(() => result.current.next())

        expect(result.current.error).toBe('self')
        expect(mocks.screenRecipient).not.toHaveBeenCalled()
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

    it.each([
        ['a WalletConnect pairing code', 'wc:abc@2'],
        ['a recovery-phrase backup', MNEMONIC_BACKUP],
    ])('keeps %s out of the field', (_, payload) => {
        mocks.readScannedAddress.mockReturnValue({ status: 'none' })
        const { result } = renderHook(() => useRecipientScreen())
        act(() => result.current.setInput('typed'))

        act(() => result.current.handleScanned(payload))

        expect(result.current.input).toBe('typed')
        expect(result.current.scanError).toEqual({ kind: 'none' })
        expect(mocks.validateRecipient).not.toHaveBeenCalled()
        expect(mocks.navigation.navigate).not.toHaveBeenCalled()
    })

    it("names the chain of an address that isn't this send's", () => {
        mocks.readScannedAddress.mockReturnValue({
            status: 'other-chain',
            chainId: 'ethereum',
        })
        const { result } = renderHook(() => useRecipientScreen())

        act(() => result.current.handleScanned('0xabc'))

        expect(result.current.input).toBe('')
        expect(result.current.scanError).toEqual({
            kind: 'other-chain',
            chainId: 'ethereum',
        })
    })

    it('pastes the clipboard into the field', async () => {
        vi.mocked(Clipboard.getStringAsync).mockResolvedValueOnce('PASTED')
        const { result } = renderHook(() => useRecipientScreen())

        await act(() => result.current.paste())

        expect(result.current.input).toBe('PASTED')
    })

    it('keeps the field as it was when the clipboard cannot be read', async () => {
        vi.mocked(Clipboard.getStringAsync).mockRejectedValueOnce(
            new Error('denied'),
        )
        const { result } = renderHook(() => useRecipientScreen())
        act(() => result.current.setInput('typed'))

        await act(() => result.current.paste())

        expect(result.current.input).toBe('typed')
    })
})
