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
import { describe, test, expect, vi, beforeEach } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useAddAccounts } from '../useAddAccounts'
import { useAccountsStore } from '../../store'
import { testAccount } from '../../__tests__/accountFactory'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: vi.fn(),
        createPersistStorage: createMockPersistStorage,
    }
})

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        deviceInfo: { getDevicePlatform: () => 'ios' },
        keyValueStorage: {
            getItem: () => null,
            setItem: () => {},
            removeItem: () => {},
        },
    }),
}))

describe('useAddAccounts', () => {
    beforeEach(() => {
        useAccountsStore.setState({
            accounts: [],
            selectedAccountId: null,
            manualAccountOrder: [],
        })
    })

    test('adds to what the store holds when called, not when rendered', () => {
        const earlier = testAccount('local', 'A', { id: '1', name: 'A' })
        const added = testAccount('local', 'B', { id: '2', name: 'B' })
        const { result } = renderHook(() => useAddAccounts())

        act(() => {
            useAccountsStore.getState().addAccounts([earlier])
            result.current.addAccounts([added])
        })

        expect(useAccountsStore.getState().accounts).toEqual([earlier, added])
    })
})
