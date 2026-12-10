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
import type { DeleteAuthorization } from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { useAccountRemovalTombstoneStore, useAccountsStore } from '../../store'
import {
    deleteAccountKeys,
    finishAccountRemovals,
    planAccountKeyRemoval,
} from '../accountKeyRemoval'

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

const removeKeyTreeSpy = vi.fn()

vi.mock('@perawallet/wallet-core-kms', () => ({
    removeKeyTree: (...args: unknown[]) => removeKeyTreeSpy(...args),
}))

const AUTHORIZATION = {} as DeleteAuthorization

const setKeystore = (...entries: [id: string, parentKeyId?: string][]) => {
    getKeystoreStore().state.keys = entries.map(([id, parentKeyId]) => ({
        id,
        type: parentKeyId ? 'ed25519' : 'seed',
        metadata: parentKeyId ? { parentKeyId } : {},
    })) as never
}

const accountOf = (id: string, keyPairId: string) =>
    buildTestAccount(
        TEST_CUSTODY.hd,
        { [FAKE_CHAIN_ID]: { address: `ADDR-${id}`, keyPairId } },
        { id },
    )

const keyRemoval = () => vi.mocked(getProvider().key.store.remove)

describe('planAccountKeyRemoval', () => {
    beforeEach(() => {
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed'])
    })

    test('names the account key and leaves the seed a sibling still uses', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-a'),
            [accountOf('b', 'key-b')],
            getKeystoreStore().state.keys,
        )

        expect(plan).toEqual({ accountId: 'a', keyIds: ['key-a'], seedIds: [] })
    })

    test('names the seed when no remaining account hangs off it', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-a'),
            [],
            getKeystoreStore().state.keys,
        )

        expect(plan).toEqual({
            accountId: 'a',
            keyIds: ['key-a'],
            seedIds: ['seed'],
        })
    })

    test('leaves out keys the keystore no longer has', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-gone'),
            [],
            getKeystoreStore().state.keys,
        )

        expect(plan).toEqual({ accountId: 'a', keyIds: [], seedIds: [] })
    })
})

describe('deleteAccountKeys', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        removeKeyTreeSpy.mockResolvedValue(undefined)
        keyRemoval().mockResolvedValue(undefined)
        setKeystore(['seed'], ['key-a', 'seed'])
        useAccountsStore.setState({ accounts: [] })
    })

    test('deletes the named keys, then the named seeds', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            [],
        )

        expect(keyRemoval()).toHaveBeenCalledWith('key-a')
        expect(removeKeyTreeSpy).toHaveBeenCalledWith(
            'seed',
            expect.any(Function),
        )
        expect(keyRemoval().mock.invocationCallOrder[0]).toBeLessThan(
            removeKeyTreeSpy.mock.invocationCallOrder[0],
        )
    })

    test('keeps a key an account holds by now', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            [accountOf('new', 'key-a')],
        )

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('skips an id the keystore no longer has', async () => {
        setKeystore()

        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            [],
        )

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('stops at the first failed delete', async () => {
        keyRemoval().mockRejectedValueOnce(new Error('keystore busy'))

        await expect(
            deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                [],
            ),
        ).rejects.toThrow('keystore busy')
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })
})

describe('finishAccountRemovals', () => {
    const first = { accountId: 'a', keyIds: ['key-a'], seedIds: [] }
    const second = { accountId: 'b', keyIds: ['key-b'], seedIds: [] }

    beforeEach(() => {
        vi.clearAllMocks()
        keyRemoval().mockResolvedValue(undefined)
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed'])
        useAccountsStore.setState({ accounts: [] })
        useAccountRemovalTombstoneStore.setState({
            tombstones: [first, second],
        })
    })

    test('clears each tombstone it finishes', async () => {
        await finishAccountRemovals(AUTHORIZATION, [first, second])

        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
    })

    test('tries every tombstone, keeps the failed one and rethrows', async () => {
        keyRemoval().mockRejectedValueOnce(new Error('keystore busy'))

        await expect(
            finishAccountRemovals(AUTHORIZATION, [first, second]),
        ).rejects.toThrow('keystore busy')

        expect(keyRemoval()).toHaveBeenCalledTimes(2)
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual([
            first,
        ])
    })

    test('does not delete a key the accounts hold again', async () => {
        useAccountsStore.setState({ accounts: [accountOf('new', 'key-a')] })

        await finishAccountRemovals(AUTHORIZATION, [first])

        expect(keyRemoval()).not.toHaveBeenCalledWith('key-a')
    })
})
