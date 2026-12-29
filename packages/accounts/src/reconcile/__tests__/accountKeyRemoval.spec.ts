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
    compactKeystoreStorage,
    forgetRemovedKeys,
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { PreservedAccountRecord, WalletAccount } from '../../models'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    AccountKeyCopiesRemainError,
    AccountsStorageUnavailableError,
} from '../../errors'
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

const holders = (
    accounts: WalletAccount[],
    preservedRecords: PreservedAccountRecord[] = [],
) => ({ accounts, preservedRecords })

const preservedNaming = (keyId: string): PreservedAccountRecord => ({
    raw: JSON.stringify({
        id: 'lost',
        chains: { algorand: { keyPairId: keyId } },
    }),
    storedVersion: 6,
    reason: 'undecodable',
})

const keyRemoval = () => vi.mocked(getProvider().key.store.remove)

describe('planAccountKeyRemoval', () => {
    beforeEach(() => {
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed'])
    })

    test('names the account key and leaves the seed a sibling still uses', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-a'),
            holders([accountOf('b', 'key-b')]),
            getKeystoreStore().state.keys,
        )

        expect(plan).toEqual({
            accountId: 'a',
            keyIds: ['key-a'],
            seedIds: [],
            belowSeedIds: [],
        })
    })

    test('names the seed when no remaining account hangs off it', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-a'),
            holders([]),
            getKeystoreStore().state.keys,
        )

        expect(plan).toEqual({
            accountId: 'a',
            keyIds: ['key-a'],
            seedIds: ['seed'],
            belowSeedIds: ['key-a', 'key-b'],
        })
    })

    test('leaves out a key a preserved record names, with its seed', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-a'),
            holders([], [preservedNaming('key-a')]),
            getKeystoreStore().state.keys,
        )

        expect(plan.keyIds).toEqual([])
        expect(plan.seedIds).toEqual([])
    })

    test('names a key the keystore no longer has, for the copies that may hold it', () => {
        const plan = planAccountKeyRemoval(
            accountOf('a', 'key-gone'),
            holders([]),
            getKeystoreStore().state.keys,
        )

        expect(plan.keyIds).toEqual(['key-gone'])
        expect(plan.seedIds).toEqual([])
    })
})

describe('deleteAccountKeys', () => {
    beforeEach(async () => {
        await useAccountsStore.persist.rehydrate()
        vi.clearAllMocks()
        removeKeyTreeSpy.mockResolvedValue(undefined)
        keyRemoval().mockResolvedValue(undefined)
        setKeystore(['seed'], ['key-a', 'seed'])
        useAccountsStore.setState({ accounts: [] })
    })

    test('deletes the named keys, then the named seeds', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([]),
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

    test.each(['seed-ed25519', 'lost-acc1-idx0-dt9'])(
        'keeps a seed that may derive a missing key (%s)',
        async missingId => {
            const isFinished = await deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                holders([accountOf('b', missingId)]),
            )

            expect(isFinished).toBe(false)
            expect(keyRemoval()).toHaveBeenCalledWith('key-a')
            expect(removeKeyTreeSpy).not.toHaveBeenCalled()
        },
    )

    test.each(['ed25519', 'quantum-pqk1', 'acc0-idx1-dt9', 'eth-acc0-idx1'])(
        "deletes a seed while the missing key is another seed's (%s)",
        async suffix => {
            setKeystore(['seed'], ['key-a', 'seed'], ['other'])

            await deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                holders([accountOf('b', `other-${suffix}`)]),
            )

            expect(removeKeyTreeSpy).toHaveBeenCalled()
        },
    )

    test('keeps a seed that may derive a listed key whose own seed is gone', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['lost-acc1-idx0-dt9', 'lost'])

        const isFinished = await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([accountOf('b', 'lost-acc1-idx0-dt9')]),
        )

        expect(isFinished).toBe(false)
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('deletes a seed while the missing key is one no seed derives', async () => {
        const isFinished = await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([accountOf('b', 'standalone-id')]),
        )

        expect(isFinished).toBe(true)
        expect(removeKeyTreeSpy).toHaveBeenCalled()
    })

    test('forgets the copies before the delete and compacts after it', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed-b'])
        await deleteAccountKeys(
            {
                accountId: 'a',
                keyIds: ['key-a'],
                seedIds: ['seed'],
                belowSeedIds: ['entropy'],
            },
            holders([accountOf('b', 'key-b')], [preservedNaming('key-c')]),
        )

        const [ids, { keyIds, isHeld }] =
            vi.mocked(forgetRemovedKeys).mock.calls[0]
        expect(ids).toEqual(['key-a', 'seed', 'entropy'])
        expect(keyIds).toEqual(['key-b'])
        expect(['key-a', 'key-b', 'key-c'].filter(isHeld)).toEqual([
            'key-b',
            'key-c',
        ])
        const order = [
            vi.mocked(forgetRemovedKeys),
            keyRemoval(),
            removeKeyTreeSpy,
            vi.mocked(compactKeystoreStorage),
        ].map(mock => mock.mock.invocationCallOrder[0])
        expect(order).toEqual([...order].sort((a, b) => a - b))
    })

    test('deletes the live keys, then throws when the copies could not be cleaned', async () => {
        vi.mocked(forgetRemovedKeys).mockReturnValueOnce(false)

        await expect(
            deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                holders([]),
            ),
        ).rejects.toBeInstanceOf(AccountKeyCopiesRemainError)

        expect(keyRemoval()).toHaveBeenCalledWith('key-a')
        expect(removeKeyTreeSpy).toHaveBeenCalled()
        expect(vi.mocked(compactKeystoreStorage)).toHaveBeenCalled()
    })

    test('keeps a key an account holds by now', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([accountOf('new', 'key-a')]),
        )

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('skips an id the keystore no longer has', async () => {
        setKeystore()

        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([]),
        )

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('keeps a key a preserved record names', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
            holders([], [preservedNaming('key-a')]),
        )

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('deletes nothing and throws while the accounts store is untrusted', async () => {
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(false)

        await expect(
            deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                holders([]),
            ),
        ).rejects.toBeInstanceOf(AccountsStorageUnavailableError)

        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
        vi.restoreAllMocks()
    })

    test('hands removeKeyTree the resolver that refuses an untrusted store', async () => {
        await deleteAccountKeys(
            { accountId: 'a', keyIds: [], seedIds: ['seed'] },
            holders([]),
        )

        const resolver = removeKeyTreeSpy.mock.calls[0][1]
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(false)
        expect(() => resolver([])).toThrow(AccountsStorageUnavailableError)
        vi.restoreAllMocks()
    })

    test('stops at the first failed delete', async () => {
        keyRemoval().mockRejectedValueOnce(new Error('keystore busy'))

        await expect(
            deleteAccountKeys(
                { accountId: 'a', keyIds: ['key-a'], seedIds: ['seed'] },
                holders([]),
            ),
        ).rejects.toThrow('keystore busy')
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })
})

describe('finishAccountRemovals', () => {
    const first = { accountId: 'a', keyIds: ['key-a'], seedIds: [] }
    const second = { accountId: 'b', keyIds: ['key-b'], seedIds: [] }

    beforeEach(async () => {
        await useAccountsStore.persist.rehydrate()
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

    test('keeps a tombstone while copies of its keys remain, and a later pass clears it', async () => {
        vi.mocked(forgetRemovedKeys).mockReturnValueOnce(false)
        await expect(
            finishAccountRemovals(AUTHORIZATION, [first, second]),
        ).rejects.toBeInstanceOf(AccountKeyCopiesRemainError)
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual([
            first,
        ])
        setKeystore()

        await finishAccountRemovals(AUTHORIZATION, [first])

        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
    })

    test('keeps the tombstone without failing while a seed is kept, and clears it once the key is back', async () => {
        const removal = { accountId: 'a', keyIds: [], seedIds: ['seed'] }
        const missing = 'seed-acc1-idx0-dt9'
        setKeystore(['seed'])
        useAccountsStore.setState({ accounts: [accountOf('c', missing)] })
        useAccountRemovalTombstoneStore.setState({ tombstones: [removal] })

        await finishAccountRemovals(AUTHORIZATION, [removal])

        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual([
            removal,
        ])

        setKeystore(['seed'], [missing, 'seed'])
        await finishAccountRemovals(AUTHORIZATION, [removal])

        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
    })

    test('does not delete a key the accounts hold again', async () => {
        useAccountsStore.setState({ accounts: [accountOf('new', 'key-a')] })

        await finishAccountRemovals(AUTHORIZATION, [first])

        expect(keyRemoval()).not.toHaveBeenCalledWith('key-a')
    })
})
