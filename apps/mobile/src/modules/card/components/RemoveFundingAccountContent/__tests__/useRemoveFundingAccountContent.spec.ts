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

import { act } from '@testing-library/react'
import { renderHook } from '@test-utils/render'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FundingType, useCardStore } from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const mocks = vi.hoisted(() => ({
    requirePinVerification: vi.fn(),
    disableAutoDraw: vi.fn(),
    showError: vi.fn(),
}))

vi.mock('@modules/security', () => ({
    useRequirePinVerification: () => ({
        requirePinVerification: mocks.requirePinVerification,
    }),
}))
vi.mock('../../../hooks', () => ({
    useAutoDrawSwitch: () => ({ disableAutoDraw: mocks.disableAutoDraw }),
    useCardErrorToast: () => mocks.showError,
    useCardScope: () => ({ chainId: 'algorand', networkId: 'mainnet' }),
}))

import { useRemoveFundingAccountContent } from '../useRemoveFundingAccountContent'

const account = {
    id: 'acc',
    chains: { algorand: { address: 'FUNDING', keyPairId: 'key' } },
    custody: { kind: 'local', seed: null },
} as WalletAccount

const MAINNET: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }
const TESTNET: ChainScope = { chainId: 'algorand', networkId: 'testnet' }
const BETANET: ChainScope = { chainId: 'algorand', networkId: 'betanet' }

describe('useRemoveFundingAccountContent', () => {
    const onContinue = vi.fn()
    const mount = (scopes = [MAINNET], unreadScopes: ChainScope[] = []) =>
        renderHook(() =>
            useRemoveFundingAccountContent({
                account,
                scopes,
                unreadScopes,
                onContinue,
            }),
        )

    beforeEach(() => {
        vi.clearAllMocks()
        mocks.requirePinVerification.mockResolvedValue(true)
        mocks.disableAutoDraw.mockResolvedValue(undefined)
        useCardStore.getState().resetState()
        useCardStore.getState().setConnectedFundingSourceAddress('FUNDING')
        useCardStore.getState().setSelectedFundingType(FundingType.Auto)
    })

    it('stops auto funding for the account, then goes on with the removal', async () => {
        const { result } = mount()

        await act(() => result.current.handleStopAndContinue())

        expect(mocks.disableAutoDraw).toHaveBeenCalledWith(account)
        expect(useCardStore.getState().selectedFundingType).toBe(
            FundingType.Manual,
        )
        expect(onContinue).toHaveBeenCalledTimes(1)
    })

    it('asks to switch network when it is only on another one', async () => {
        const { result } = mount([TESTNET])

        expect(result.current.networkToSwitchTo).toBe('TestNet')
        expect(result.current.isUnread).toBe(false)
    })

    it('does not say it is on for another network that could not be read', async () => {
        const { result } = mount([TESTNET], [TESTNET])

        expect(result.current.networkToSwitchTo).toBe('TestNet')
        expect(result.current.isUnread).toBe(true)
    })

    it.each([
        ['the selected one', [MAINNET, TESTNET], MAINNET],
        ['another one', [BETANET, TESTNET], BETANET],
    ])(
        'says where it is on before %s that could not be read',
        async (_, scopes, unread) => {
            const { result } = mount(scopes, [unread])

            expect(result.current.networkToSwitchTo).toBe('TestNet')
            expect(result.current.isUnread).toBe(false)
        },
    )

    it('stops it here, then says the other network could not be read', async () => {
        const { result } = mount([MAINNET, TESTNET], [TESTNET])
        expect(result.current.networkToSwitchTo).toBeUndefined()
        expect(result.current.isUnread).toBe(false)

        await act(() => result.current.handleStopAndContinue())

        expect(result.current.networkToSwitchTo).toBe('TestNet')
        expect(result.current.isUnread).toBe(true)
    })

    it('stops it here, then asks to switch to the other network it is on', async () => {
        const { result } = mount([TESTNET, MAINNET])
        expect(result.current.networkToSwitchTo).toBeUndefined()

        await act(() => result.current.handleStopAndContinue())

        expect(mocks.disableAutoDraw).toHaveBeenCalledTimes(1)
        expect(result.current.networkToSwitchTo).toBe('TestNet')
        expect(useCardStore.getState().selectedFundingType).toBe(
            FundingType.Manual,
        )
        expect(onContinue).not.toHaveBeenCalled()
    })

    it('leaves the funding type of another connected account alone', async () => {
        useCardStore.getState().setConnectedFundingSourceAddress('OTHER')
        const { result } = mount()

        await act(() => result.current.handleStopAndContinue())

        expect(useCardStore.getState().selectedFundingType).toBe(
            FundingType.Auto,
        )
        expect(onContinue).toHaveBeenCalledTimes(1)
    })

    it('removes nothing when the PIN is refused', async () => {
        mocks.requirePinVerification.mockResolvedValue(false)
        const { result } = mount()

        await act(() => result.current.handleStopAndContinue())

        expect(mocks.disableAutoDraw).not.toHaveBeenCalled()
        expect(onContinue).not.toHaveBeenCalled()
    })

    it('removes nothing and says why when the switch fails', async () => {
        const failure = new Error('algod down')
        mocks.disableAutoDraw.mockRejectedValue(failure)
        const { result } = mount()

        await act(() => result.current.handleStopAndContinue())

        expect(mocks.showError).toHaveBeenCalledWith(failure)
        expect(useCardStore.getState().selectedFundingType).toBe(
            FundingType.Auto,
        )
        expect(onContinue).not.toHaveBeenCalled()
    })

    it('removes nothing when the sheet closed while the switch confirmed', async () => {
        let confirm: () => void = () => {}
        mocks.disableAutoDraw.mockReturnValue(
            new Promise<void>(resolve => {
                confirm = resolve
            }),
        )
        const { result, unmount } = mount()

        let stopping: Promise<void> = Promise.resolve()
        await act(async () => {
            stopping = result.current.handleStopAndContinue()
        })
        unmount()
        confirm()
        await stopping

        expect(onContinue).not.toHaveBeenCalled()
    })

    it('sends one switch for a double tap', async () => {
        const { result } = mount()

        await act(async () => {
            await Promise.all([
                result.current.handleStopAndContinue(),
                result.current.handleStopAndContinue(),
            ])
        })

        expect(mocks.disableAutoDraw).toHaveBeenCalledTimes(1)
        expect(onContinue).toHaveBeenCalledTimes(1)
    })
})
