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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import { getKeystoreStore } from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    isAccountRemovalTombstoneStoreReadable,
    useAccountRemovalTombstoneStore,
} from '../removalTombstones'
import { useAccountsStore } from '../store'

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

const tombstones = () => useAccountRemovalTombstoneStore.getState().tombstones

const hdAccount = (id: string, keyPairId: string) =>
    buildTestAccount(
        { ...TEST_CUSTODY.hd, hd: { account: 0, keyIndex: 0 } },
        { [FAKE_CHAIN_ID]: { address: `ADDR-${id}`, keyPairId } },
        { id },
    )

describe('useAccountRemovalTombstoneStore', () => {
    beforeEach(() => {
        useAccountRemovalTombstoneStore.setState({ tombstones: [] })
        useAccountsStore.setState({ accounts: [] })
        getKeystoreStore().state.keys = [
            { id: 'seed', type: 'seed', metadata: {} },
            { id: 'key-1', type: 'ed25519', metadata: { parentKeyId: 'seed' } },
        ] as never
    })

    test('replaces the tombstone of an account removed a second time', () => {
        const { addTombstone } = useAccountRemovalTombstoneStore.getState()

        addTombstone({ accountId: 'a', keyIds: ['key-1'], seedIds: [] })
        addTombstone({ accountId: 'a', keyIds: ['key-2'], seedIds: ['seed'] })

        expect(tombstones()).toEqual([
            { accountId: 'a', keyIds: ['key-2'], seedIds: ['seed'] },
        ])
    })

    test('clears one account tombstone and keeps the others', () => {
        const { addTombstone, clearTombstone } =
            useAccountRemovalTombstoneStore.getState()
        addTombstone({ accountId: 'a', keyIds: ['key-1'], seedIds: [] })
        addTombstone({ accountId: 'b', keyIds: ['key-2'], seedIds: [] })

        clearTombstone('a')

        expect(tombstones().map(({ accountId }) => accountId)).toEqual(['b'])
    })

    test('forgets a tombstone whose key an account references again', () => {
        const { addTombstone, forgetReferencedBy } =
            useAccountRemovalTombstoneStore.getState()
        addTombstone({ accountId: 'a', keyIds: ['key-1'], seedIds: [] })
        addTombstone({ accountId: 'b', keyIds: ['key-2'], seedIds: [] })

        forgetReferencedBy([hdAccount('new', 'key-1')])

        expect(tombstones().map(({ accountId }) => accountId)).toEqual(['b'])
    })

    test('forgets a tombstone whose seed sits above a referenced key', () => {
        const { addTombstone, forgetReferencedBy } =
            useAccountRemovalTombstoneStore.getState()
        addTombstone({ accountId: 'a', keyIds: [], seedIds: ['seed'] })

        forgetReferencedBy([hdAccount('new', 'key-1')])

        expect(tombstones()).toEqual([])
    })

    test('setAccounts drops the tombstone of a key that is imported again', () => {
        useAccountRemovalTombstoneStore
            .getState()
            .addTombstone({ accountId: 'a', keyIds: ['key-1'], seedIds: [] })

        useAccountsStore.getState().setAccounts([hdAccount('new', 'key-1')])

        expect(tombstones()).toEqual([])
    })

    test('setAccounts keeps the tombstone of a key no account holds', () => {
        useAccountRemovalTombstoneStore
            .getState()
            .addTombstone({ accountId: 'a', keyIds: ['key-1'], seedIds: [] })

        useAccountsStore.getState().setAccounts([])

        expect(tombstones()).toHaveLength(1)
    })

    test('reports an unreadable load, and a later readable one clears it', async () => {
        const storage = getProvider().keyValueStorage
        const getItem = vi
            .spyOn(storage, 'getItem')
            .mockImplementationOnce(() => {
                throw new Error('storage offline')
            })

        await useAccountRemovalTombstoneStore.persist.rehydrate()
        expect(isAccountRemovalTombstoneStoreReadable()).toBe(false)

        await useAccountRemovalTombstoneStore.persist.rehydrate()
        expect(isAccountRemovalTombstoneStoreReadable()).toBe(true)
        getItem.mockRestore()
    })
})
