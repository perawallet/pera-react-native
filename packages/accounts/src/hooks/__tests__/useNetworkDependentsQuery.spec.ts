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
import React from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { testAccount } from '../../__tests__/accountFactory'
import {
    fakeAccountsChain,
    registerFakeAccountsChain,
    registerFakeNativeAsset,
} from '../../__tests__/fakeAccountsChain'
import type { WalletAccount } from '../../models'
import { useNetworkDependentsQuery } from '../useNetworkDependentsQuery'

const gate = vi.hoisted(() => ({ isOn: true }))

vi.mock('@perawallet/wallet-core-chain-shared', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-chain-shared')
    >()),
    useChainCapabilityCheck: () => () => gate.isOn,
}))

const fetchDelegated = () =>
    vi.mocked(fakeAccountsChain().adapter.authority!.fetchDelegatedAddresses)

const render = (account: WalletAccount, enabled = true) => {
    const client = new QueryClient()
    return renderHook(() => useNetworkDependentsQuery(account, { enabled }), {
        wrapper: ({ children }: { children: React.ReactNode }) =>
            React.createElement(QueryClientProvider, { client }, children),
    })
}

describe('useNetworkDependentsQuery', () => {
    beforeEach(() => {
        gate.isOn = true
        registerFakeAccountsChain()
        registerFakeNativeAsset()
    })

    afterEach(() => onlineManager.setOnline(true))

    it('counts each account the key signs for once, across every network', async () => {
        fetchDelegated().mockImplementation(async (_address, { networkId }) =>
            networkId === 'mainnet' ? ['D1', 'D2'] : ['D2'],
        )

        const { result } = render(testAccount('local', 'A'))

        expect(result.current.isChecking).toBe(true)
        await waitFor(() => expect(result.current.isChecking).toBe(false))
        expect(result.current).toEqual({
            dependentCount: 2,
            isChecking: false,
            isUnverified: false,
        })
        expect(
            fetchDelegated().mock.calls.map(([, { networkId }]) => networkId),
        ).toEqual(expect.arrayContaining(['mainnet', 'testnet']))
    })

    it('says the answer is incomplete when a network fails, without retrying', async () => {
        fetchDelegated().mockImplementation(async (_address, { networkId }) => {
            if (networkId === 'mainnet') throw new Error('indexer down')
            return []
        })

        const { result } = render(testAccount('local', 'A'))

        await waitFor(() => expect(result.current.isChecking).toBe(false))
        expect(result.current.isUnverified).toBe(true)
    })

    it('does not wait for a connection while offline', () => {
        onlineManager.setOnline(false)

        const { result } = render(testAccount('local', 'A'))

        expect(result.current).toEqual({
            dependentCount: 0,
            isChecking: false,
            isUnverified: true,
        })
    })

    it('still counts accounts rekeyed before the capability was switched off', async () => {
        gate.isOn = false
        fetchDelegated().mockResolvedValue(['D1'])

        const { result } = render(testAccount('local', 'A'))

        await waitFor(() => expect(result.current.dependentCount).toBe(1))
    })

    it('asks nothing for a chain this build does not register', () => {
        getProvider().chains.reset()

        const { result } = render(testAccount('local', 'A'))

        expect(result.current.isChecking).toBe(false)
        expect(fetchDelegated()).not.toHaveBeenCalled()
    })

    it.each([
        ['a hardware account', testAccount('hardware', 'A'), true],
        ['a watch account', testAccount('watch', 'A'), true],
        ['a check not asked for', testAccount('local', 'A'), false],
    ])('asks nothing for %s', (_name, account, enabled) => {
        const { result } = render(account, enabled)

        expect(result.current).toEqual({
            dependentCount: 0,
            isChecking: false,
            isUnverified: false,
        })
        expect(fetchDelegated()).not.toHaveBeenCalled()
    })
})
