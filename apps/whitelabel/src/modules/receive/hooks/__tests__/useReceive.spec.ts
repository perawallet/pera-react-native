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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const ALGO_ADDR = 'ALGOADDR'
const EVM_ADDR = '0xAbCd'

const mocks = vi.hoisted(() => ({
    account: null as unknown,
    brandChains: ['algorand'] as string[],
    setStringAsync: vi.fn(),
    codec: {
        isValid: vi.fn(() => true),
        normalize: vi.fn((address: string) => address),
    },
}))

vi.mock('expo-clipboard', () => ({
    setStringAsync: mocks.setStringAsync,
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useSelectedAccount: () => mocks.account,
    chainAccountOf: (
        account: { chains: Record<string, { address: string }> },
        chainId: string,
    ) => account.chains[chainId],
    addressOn: (
        account: { chains: Record<string, { address: string }> },
        scope: { chainId: string },
    ) => account.chains[scope.chainId]?.address,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useSelectedScope: (chainId: string) => ({ chainId, networkId: 'mainnet' }),
}))

vi.mock('@perawallet/wallet-core-chain-contract', () => ({
    addressCodecs: { has: () => true, get: () => mocks.codec },
}))

vi.mock('../../../../brand', () => ({
    useBrand: () => ({ chains: mocks.brandChains }),
}))

import { useReceive } from '../useReceive'

const setAccount = (chains: Record<string, string>) => {
    mocks.account = {
        id: 'account-1',
        chains: Object.fromEntries(
            Object.entries(chains).map(([id, address]) => [id, { address }]),
        ),
    }
}

describe('useReceive', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.useFakeTimers()
        mocks.brandChains = ['algorand']
        mocks.codec.isValid.mockReturnValue(true)
        setAccount({ algorand: ALGO_ADDR })
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it("lists the account's chains that the brand ships, in brand order", () => {
        mocks.brandChains = ['base', 'algorand']
        setAccount({ algorand: ALGO_ADDR, base: EVM_ADDR, ethereum: EVM_ADDR })

        const { result } = renderHook(() => useReceive())

        expect(result.current.chainIds).toEqual(['base', 'algorand'])
    })

    it('starts on the initial chain, else the first', () => {
        mocks.brandChains = ['algorand', 'base']
        setAccount({ algorand: ALGO_ADDR, base: EVM_ADDR })

        const withInitial = renderHook(() => useReceive('base'))
        const without = renderHook(() => useReceive())

        expect(withInitial.result.current.chainId).toBe('base')
        expect(withInitial.result.current.address).toBe(EVM_ADDR)
        expect(without.result.current.chainId).toBe('algorand')
    })

    it('ignores an initial chain the account cannot receive on', () => {
        const { result } = renderHook(() => useReceive('base'))

        expect(result.current.chainId).toBe('algorand')
    })

    it('switches the address with the chain', () => {
        mocks.brandChains = ['algorand', 'base']
        setAccount({ algorand: ALGO_ADDR, base: EVM_ADDR })
        const { result } = renderHook(() => useReceive())

        act(() => result.current.setChainId('base'))

        expect(result.current.address).toBe(EVM_ADDR)
    })

    it("returns the codec's canonical address, and nothing for an invalid one", () => {
        mocks.codec.normalize.mockReturnValueOnce('CANONICAL')
        const valid = renderHook(() => useReceive())
        mocks.codec.isValid.mockReturnValue(false)
        const invalid = renderHook(() => useReceive())

        expect(valid.result.current.address).toBe('CANONICAL')
        expect(invalid.result.current.address).toBe('')
    })

    it('copies the address and resets hasCopied after 2 seconds', async () => {
        const { result } = renderHook(() => useReceive())

        await act(async () => {
            await result.current.copy()
        })

        expect(mocks.setStringAsync).toHaveBeenCalledWith(ALGO_ADDR)
        expect(result.current.hasCopied).toBe(true)

        act(() => {
            vi.advanceTimersByTime(2000)
        })

        expect(result.current.hasCopied).toBe(false)
    })

    it('copies nothing when there is no address', async () => {
        mocks.codec.isValid.mockReturnValue(false)
        const { result } = renderHook(() => useReceive())

        await act(async () => {
            await result.current.copy()
        })

        expect(mocks.setStringAsync).not.toHaveBeenCalled()
        expect(result.current.hasCopied).toBe(false)
    })

    it('keeps hasCopied false when the clipboard refuses the copy', async () => {
        mocks.setStringAsync.mockRejectedValueOnce(new Error('denied'))
        const { result } = renderHook(() => useReceive())

        await act(async () => {
            await result.current.copy()
        })

        expect(result.current.hasCopied).toBe(false)
    })
})
