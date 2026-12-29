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

import { renderHook } from '@test-utils/render'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OnboardingStep, useCardStore } from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'

const mocks = vi.hoisted(() => ({
    canAutoFund: true,
    read: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-card', async importOriginal => ({
    ...(await importOriginal<object>()),
    readCardAutoDrawEnabled: mocks.read,
}))
vi.mock('../useCardFundingSourcePicker', () => ({
    canAutoFund: () => mocks.canAutoFund,
}))

import { useAccountAutoFundingCheck } from '../useAccountAutoFundingCheck'

const account = {
    id: 'acc',
    chains: { algorand: { address: 'FUNDING', keyPairId: 'key' } },
    custody: { kind: 'local', seed: null },
} as WalletAccount

const check = () =>
    renderHook(() => useAccountAutoFundingCheck(account)).result.current()

describe('useAccountAutoFundingCheck', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.canAutoFund = true
        useCardStore.getState().resetState()
    })
    afterEach(() => vi.useRealTimers())

    const MAINNET = { chainId: 'algorand', networkId: 'mainnet' }
    const TESTNET = { chainId: 'algorand', networkId: 'testnet' }
    const answer = (byNetwork: Record<string, () => Promise<boolean>>) =>
        mocks.read.mockImplementation(
            ({ networkId }: { networkId: string }) =>
                byNetwork[networkId]?.() ?? Promise.resolve(false),
        )
    const on = async () => true
    const unreadable = async () => {
        throw new Error('offline')
    }

    it.each([MAINNET, TESTNET])(
        'finds auto funding on $networkId, whichever network is selected',
        async scope => {
            answer({ [scope.networkId]: on })

            expect(await check()).toEqual({
                scopes: [scope],
                unreadScopes: [],
            })
            expect(mocks.read).toHaveBeenCalledWith(scope, 'FUNDING')
        },
    )

    it('finds nothing when every network reads off', async () => {
        answer({})

        expect(await check()).toEqual({ scopes: [], unreadScopes: [] })
    })

    it.each([
        { name: 'one network', networks: ['testnet'] },
        { name: 'every network', networks: ['mainnet', 'testnet'] },
    ])(
        'finds nothing when $name could not be read and nothing says there is a card',
        async ({ networks }) => {
            answer(Object.fromEntries(networks.map(id => [id, unreadable])))

            expect(await check()).toEqual({ scopes: [], unreadScopes: [] })
        },
    )

    it.each([
        {
            name: 'a signed-in card',
            state: { onboardingStep: OnboardingStep.Completed },
        },
        { name: 'a card user', state: { cardUserId: 'user-1' } },
        { name: 'an escrow card', state: { escrowCardAddress: 'ESCROW' } },
    ])(
        'reports a network it could not read as unread, not off, on a device with $name',
        async ({ state }) => {
            useCardStore.setState(state)
            answer({ testnet: unreadable })

            expect(await check()).toEqual({
                scopes: [TESTNET],
                unreadScopes: [TESTNET],
            })
        },
    )

    it('keeps an unread network next to one that is on, card known or not', async () => {
        answer({ mainnet: unreadable, testnet: on })

        expect(await check()).toEqual({
            scopes: [MAINNET, TESTNET],
            unreadScopes: [MAINNET],
        })
    })

    it('gives up on a chain that never answers', async () => {
        vi.useFakeTimers()
        useCardStore.setState({ cardUserId: 'user-1' })
        answer({ mainnet: () => new Promise(() => {}) })

        const result = check()
        await vi.advanceTimersByTimeAsync(10_000)

        expect(await result).toEqual({
            scopes: [MAINNET],
            unreadScopes: [MAINNET],
        })
    })

    it('asks nothing for an account that cannot sign the delegation', async () => {
        mocks.canAutoFund = false

        expect(await check()).toEqual({ scopes: [], unreadScopes: [] })
        expect(mocks.read).not.toHaveBeenCalled()
    })
})
