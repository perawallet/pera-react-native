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

import type { PropsWithChildren } from 'react'
import { act, renderHook } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useSecurityStore } from '@perawallet/wallet-core-security'
import { useDeviceProofSync } from '@perawallet/wallet-core-signing'
import { useDeviceProofLifecycle } from '../useDeviceProofLifecycle'

vi.unmock('@perawallet/wallet-core-swaps')
vi.unmock('@perawallet/wallet-core-messages')
vi.unmock('@perawallet/wallet-core-multisig')
vi.unmock('@perawallet/wallet-core-onramp')
vi.unmock('@perawallet/wallet-core-security')
vi.mock('@perawallet/wallet-core-signing', () => ({
    useDeviceProofSync: vi.fn(),
}))

const lastSync = () => vi.mocked(useDeviceProofSync).mock.lastCall![0]

describe('useDeviceProofLifecycle', () => {
    let client: QueryClient
    const mount = (isEnabled: boolean) =>
        renderHook(props => useDeviceProofLifecycle(props), {
            initialProps: { isEnabled },
            wrapper: ({ children }: PropsWithChildren) => (
                <QueryClientProvider client={client}>
                    {children}
                </QueryClientProvider>
            ),
        })
    const setLocked = (isLocked: boolean) =>
        act(() => useSecurityStore.getState().setAppLockActive(isLocked))

    beforeEach(() => {
        client = new QueryClient()
        useSecurityStore.getState().setAppLockActive(true)
    })

    it('is active only while enabled and unlocked', () => {
        const { rerender } = mount(false)
        setLocked(false)
        expect(lastSync().isActive).toBe(false)

        rerender({ isEnabled: true })
        expect(lastSync().isActive).toBe(true)

        setLocked(true)
        expect(lastSync().isActive).toBe(false)
    })

    it('closes the gate with the lock, and while a return is not checked yet', () => {
        const { gate } = (mount(true), lastSync())
        const store = useSecurityStore.getState()
        const onChange = vi.fn()
        const unsubscribe = gate.subscribe(onChange)

        setLocked(false)
        expect(gate.isOpen()).toBe(true)
        act(() => store.setLockCheckDue(true))
        expect(gate.isOpen()).toBe(false)
        act(() => store.setLockCheckDue(false))
        expect(gate.isOpen()).toBe(true)
        store.setAppLockActive(true)
        expect(gate.isOpen()).toBe(false)
        expect(onChange).toHaveBeenCalledTimes(4)
        unsubscribe()
    })

    it('reads every private list again after a proof, and nothing else', () => {
        const opened = [
            ['notifications', 'inbox', { deviceID: '1' }],
            ['notifications', 'notification-status', {}],
            ['multisig', 'sign-request', '1'],
            ['swaps', 'history-infinite', { accounts: [] }],
            ['swaps', 'distinct-pairs-history', { accounts: [] }],
            ['onramp', 'history', 'ADDR'],
        ]
        const others = [
            ['accounts', 'balances'],
            ['swaps', 'pairs'],
        ]
        for (const key of [...opened, ...others]) client.setQueryData(key, [])
        mount(true)

        act(() => lastSync().onProven())

        const stale = client
            .getQueryCache()
            .getAll()
            .filter(({ state }) => state.isInvalidated)
        expect(stale.map(({ queryKey }) => queryKey)).toEqual(opened)
    })
})
