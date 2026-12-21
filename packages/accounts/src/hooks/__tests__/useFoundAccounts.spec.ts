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
import { beforeEach, describe, expect, test, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { FOUND_ACCOUNTS_SNOOZE_MS } from '../../reconcile'
import {
    useAccountRecoveryStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
} from '../../store'
import { useFoundAccounts } from '../useFoundAccounts'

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

const found = buildTestAccount(
    TEST_CUSTODY.local,
    { [FAKE_CHAIN_ID]: { address: 'ADDR-1', keyPairId: 'raw-1' } },
    { id: 'found-1', name: 'Savings' },
)

describe('useFoundAccounts', () => {
    beforeEach(() => {
        useAccountsStore.setState({ accounts: [] })
        useAccountRecoveryStore.getState().resetState()
        useFoundAccountDeclinesStore.getState().resetState()
        getKeystoreStore().state.keys = [
            { id: 'raw-1', type: 'ed25519', metadata: {} },
        ] as never
    })

    test('offers nothing when no wallet was found', () => {
        const { result } = renderHook(() => useFoundAccounts())

        expect(result.current.isOffered).toBe(false)
        expect(result.current.foundAccounts).toEqual([])
    })

    test('offers the found wallets once the reconciliation has set them', () => {
        const { result } = renderHook(() => useFoundAccounts())

        act(() => {
            useAccountRecoveryStore.getState().setReconciliation({
                foundAccounts: [found],
                keylessAccountIds: [],
            })
        })

        expect(result.current.isOffered).toBe(true)
        expect(result.current.foundAccounts).toEqual([found])
    })

    test('snooze ends the offer and declines its keys for the snooze period, keeping them', () => {
        vi.useFakeTimers({ now: 1_800_000_000_000 })
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [found],
            keylessAccountIds: [],
        })
        const { result } = renderHook(() => useFoundAccounts())

        act(() => result.current.snooze())

        expect(result.current.isOffered).toBe(false)
        expect(useFoundAccountDeclinesStore.getState().declinedKeys).toEqual({
            'raw-1': 1_800_000_000_000 + FOUND_ACCOUNTS_SNOOZE_MS,
        })
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toEqual([
            'raw-1',
        ])
        vi.useRealTimers()
    })

    test('decline ends the offer and declines its keys for good, keeping them', () => {
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [found],
            keylessAccountIds: [],
        })
        const { result } = renderHook(() => useFoundAccounts())

        act(() => result.current.decline())

        expect(result.current.isOffered).toBe(false)
        expect(useFoundAccountDeclinesStore.getState().declinedKeys).toEqual({
            'raw-1': null,
        })
        expect(getKeystoreStore().state.keys.map(({ id }) => id)).toEqual([
            'raw-1',
        ])
        expect(useAccountsStore.getState().accounts).toEqual([])
    })

    test('restore adds the found accounts to the wallet and ends the offer', () => {
        useAccountRecoveryStore.getState().setReconciliation({
            foundAccounts: [found],
            keylessAccountIds: [],
        })
        const { result } = renderHook(() => useFoundAccounts())

        let restored: unknown[] = []
        act(() => {
            restored = result.current.restore()
        })

        expect(restored).toHaveLength(1)
        expect(
            useAccountsStore.getState().accounts.map(({ id }) => id),
        ).toEqual(['found-1'])
        expect(result.current.isOffered).toBe(false)
    })
})
