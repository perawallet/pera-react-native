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

// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    deviceChainAdapters,
    type DeviceChainMuteChannel,
} from '../../registrations/chain-adapter'
import { useChainsDeviceCanMute } from '../useChainsDeviceCanMute'

const mocks = vi.hoisted(() => ({
    isV4: true,
    refusedChains: new Set<string>(),
}))

// Refusal is decided here; the real module still notifies subscribers.
vi.mock('@perawallet/wallet-core-config', async importOriginal => ({
    ...(await importOriginal<object>()),
    isPeraScopeRefused: ({ chainId }: { chainId: string }) =>
        mocks.refusedChains.has(chainId),
}))

vi.mock('../registrationApi', () => ({
    isDeviceRegistrationV4Enabled: () => mocks.isV4,
}))

const register = (
    chainId: ChainId,
    muteChannel?: DeviceChainMuteChannel,
    isOnV3DevicesApi?: boolean,
) =>
    deviceChainAdapters.register({
        chainId,
        accountTypeOf: () => 'hdWallet',
        rankOf: () => 0,
        ...(muteChannel === undefined ? {} : { muteChannel }),
        ...(isOnV3DevicesApi === undefined ? {} : { isOnV3DevicesApi }),
    })

const holding = (...chainIds: ChainId[]) => [
    {
        chains: Object.fromEntries(
            chainIds.map(chainId => [chainId, { address: `addr-${chainId}` }]),
        ),
    },
]

describe('useChainsDeviceCanMute', () => {
    beforeEach(() => {
        mocks.isV4 = true
        mocks.refusedChains.clear()
        deviceChainAdapters.reset()
    })

    it('lists the chains the device can mute that an account holds, in registry order', () => {
        register('ethereum', 'mutedChains')
        register('algorand', 'accountItems', true)
        const accounts = holding('ethereum', 'algorand')

        const { result } = renderHook(() => useChainsDeviceCanMute(accounts))

        expect(result.current).toEqual(['algorand', 'ethereum'])
    })

    it('leaves out a chain no account holds', () => {
        register('algorand', 'accountItems', true)
        register('ethereum', 'mutedChains')
        const accounts = holding('ethereum')

        const { result } = renderHook(() => useChainsDeviceCanMute(accounts))

        expect(result.current).toEqual(['ethereum'])
    })

    it('leaves out a chain whose adapter has no mute channel', () => {
        register('algorand')
        register('ethereum', 'mutedChains')
        const accounts = holding('ethereum', 'algorand')

        const { result } = renderHook(() => useChainsDeviceCanMute(accounts))

        expect(result.current).toEqual(['ethereum'])
    })

    it('lists only the account-items chain while v4 registration is off, and follows the flag when it flips', () => {
        register('ethereum', 'mutedChains')
        register('algorand', 'accountItems', true)
        const accounts = holding('ethereum', 'algorand')
        mocks.isV4 = false
        const { result, rerender } = renderHook(() =>
            useChainsDeviceCanMute(accounts),
        )
        expect(result.current).toEqual(['algorand'])

        mocks.isV4 = true
        rerender()

        expect(result.current).toEqual(['algorand', 'ethereum'])
    })

    it('keeps its identity while the set is unchanged', () => {
        register('ethereum', 'mutedChains')
        const accounts = holding('ethereum')
        const { result, rerender } = renderHook(() =>
            useChainsDeviceCanMute(accounts),
        )
        const first = result.current

        rerender()

        expect(result.current).toBe(first)
    })

    it('drops a chain once its network is refused, without another render cause', async () => {
        const { markPeraScopeRefused } =
            await import('@perawallet/wallet-core-config')
        register('algorand', 'accountItems', true)
        register('ethereum', 'mutedChains')
        const accounts = holding('ethereum', 'algorand')
        const { result } = renderHook(() => useChainsDeviceCanMute(accounts))
        expect(result.current).toEqual(['algorand', 'ethereum'])

        mocks.refusedChains.add('ethereum')
        act(() => {
            markPeraScopeRefused({ chainId: 'ethereum', networkId: 'mainnet' })
        })

        expect(result.current).toEqual(['algorand'])
    })
})
