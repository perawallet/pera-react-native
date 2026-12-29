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
import { useCardStore } from '@perawallet/wallet-core-card'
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
                isUnchecked: false,
                scopes: [scope],
            })
            expect(mocks.read).toHaveBeenCalledWith(scope, 'FUNDING')
        },
    )

    it('finds nothing when every network reads off', async () => {
        answer({})

        expect(await check()).toEqual({ isUnchecked: false, scopes: [] })
    })

    it('reports a network it could not read, not off', async () => {
        answer({ mainnet: unreadable })

        expect(await check()).toEqual({ isUnchecked: true, scopes: [MAINNET] })
    })

    it('keeps an unread network next to one that is on', async () => {
        answer({ mainnet: unreadable, testnet: on })

        expect(await check()).toEqual({
            isUnchecked: false,
            scopes: [MAINNET, TESTNET],
        })
    })

    it('gives up on a chain that never answers', async () => {
        vi.useFakeTimers()
        answer({ mainnet: () => new Promise(() => {}) })

        const result = check()
        await vi.advanceTimersByTimeAsync(10_000)

        expect(await result).toEqual({ isUnchecked: true, scopes: [MAINNET] })
    })

    it('asks nothing for an account that cannot sign the delegation', async () => {
        mocks.canAutoFund = false

        expect(await check()).toEqual({ isUnchecked: false, scopes: [] })
        expect(mocks.read).not.toHaveBeenCalled()
    })
})
