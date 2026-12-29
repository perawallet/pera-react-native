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

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import {
    quarantineKeyFor,
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import { FAKE_CHAIN_ID } from '../../__tests__/fakeAccountsChain'
import { deriveClaimedKey } from '../../key-claims'
import type {
    AccountRemovalTombstone,
    PreservedAccountRecord,
    WalletAccount,
} from '../../models'
import {
    useAccountRecoveryStore,
    rehydrateAccountsStore,
    useAccountRemovalTombstoneStore,
    useAccountsStore,
    useFoundAccountDeclinesStore,
} from '../../store'
import { buildFoundAccounts } from '../foundAccounts'
import {
    classifyAccountsAndKeys,
    reconcileAccountsAndKeys,
} from '../reconcileAccountsAndKeys'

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

const kms = vi.hoisted(() => ({
    provisional: [] as string[],
    removeKeyTree: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-kms', () => ({
    readProvisionalSeeds: () => kms.provisional,
    removeKeyTree: (...args: unknown[]) => kms.removeKeyTree(...args),
}))

vi.mock('../foundAccounts', () => ({
    buildFoundAccounts: vi.fn(),
}))

const sweep = vi.hoisted(() => vi.fn())

vi.mock('../../import-session/sweepAbandonedImportSeeds', () => ({
    sweepAbandonedImportSeeds: sweep,
}))

const writeBlocked = vi.hoisted(() => ({ value: false }))

vi.mock('../../store', async importOriginal => {
    const original = await importOriginal<typeof import('../../store')>()
    return {
        ...original,
        isAccountsStoreTrustedForDeletion: () =>
            original.useAccountsStore.persist.hasHydrated() &&
            !writeBlocked.value,
    }
})

type KeyFixture = [id: string, parentKeyId?: string]

const setKeystore = (...entries: KeyFixture[]) => {
    getKeystoreStore().state.keys = entries.map(([id, parentKeyId]) => ({
        id,
        type: parentKeyId ? 'ed25519' : 'seed',
        metadata: parentKeyId ? { parentKeyId } : {},
    })) as never
}

const keyIds = () => getKeystoreStore().state.keys.map(key => key.id)

const accountOf = (id: string, keyPairId: string): WalletAccount =>
    buildTestAccount(
        TEST_CUSTODY.local,
        {
            [FAKE_CHAIN_ID]: {
                address: `ADDR-SECRET-${id}`,
                keyPairId,
            },
        },
        { id, name: `Name ${id}` },
    )

const watchAccount = (id: string): WalletAccount =>
    buildTestAccount(
        TEST_CUSTODY.watch,
        { [FAKE_CHAIN_ID]: { address: `ADDR-SECRET-${id}` } },
        { id },
    )

const classify = (
    input: Partial<Parameters<typeof classifyAccountsAndKeys>[0]> = {},
) =>
    classifyAccountsAndKeys({
        accounts: [],
        preservedRecords: [],
        keys: getKeystoreStore().state.keys,
        tombstones: [],
        provisionalSeedIds: [],
        ...input,
    })

const unreferencedIds = (
    input: Partial<Parameters<typeof classifyAccountsAndKeys>[0]> = {},
) => classify(input).unreferencedKeys.map(key => key.id)

describe('classifyAccountsAndKeys', () => {
    beforeEach(() => {
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed'], ['raw-c'])
    })

    test('treats a key an account holds, and the seed above it, as referenced', () => {
        expect(
            unreferencedIds({ accounts: [accountOf('a', 'key-a')] }),
        ).toEqual(['key-b', 'raw-c'])
    })

    test('offers every key when no account holds one', () => {
        expect(unreferencedIds()).toEqual(['seed', 'key-a', 'key-b', 'raw-c'])
    })

    test('leaves out a key a preserved record still names', () => {
        const preservedRecords: PreservedAccountRecord[] = [
            {
                raw: JSON.stringify({ keyPairId: 'raw-c' }),
                storedVersion: 6,
                reason: 'unreadable',
            } as PreservedAccountRecord,
        ]

        expect(unreferencedIds({ preservedRecords })).not.toContain('raw-c')
    })

    test('leaves out a key a flow is deriving right now', async () => {
        let finish: (value: { keyPairId: string }) => void = () => {}
        const deriving = deriveClaimedKey(
            'raw-c',
            () => new Promise(resolve => (finish = resolve)),
        )

        expect(unreferencedIds()).not.toContain('raw-c')

        finish({ keyPairId: 'raw-c' })
        await deriving
    })

    test('leaves out the keys under a seed a tombstone names', () => {
        const tombstones: AccountRemovalTombstone[] = [
            { accountId: 'gone', keyIds: [], seedIds: ['seed'] },
        ]

        expect(unreferencedIds({ tombstones })).toEqual(['raw-c'])
    })

    test('leaves out a key a tombstone names', () => {
        const tombstones: AccountRemovalTombstone[] = [
            { accountId: 'gone', keyIds: ['key-a'], seedIds: [] },
        ]

        expect(unreferencedIds({ tombstones })).not.toContain('key-a')
        expect(unreferencedIds({ tombstones })).toContain('key-b')
    })

    test('leaves out the keys under a seed an import still holds provisional', () => {
        expect(unreferencedIds({ provisionalSeedIds: ['seed'] })).toEqual([
            'raw-c',
        ])
    })

    test('marks a local account whose key is missing as keyless', () => {
        const accounts = [
            accountOf('a', 'key-a'),
            accountOf('lost', 'key-lost'),
        ]

        expect(classify({ accounts }).keylessAccountIds).toEqual(['lost'])
    })

    test('marks a local account whose key has lost its parent seed as keyless', () => {
        setKeystore(['key-a', 'seed'])

        expect(
            classify({ accounts: [accountOf('a', 'key-a')] }).keylessAccountIds,
        ).toEqual(['a'])
    })

    test('never marks an account without local custody as keyless', () => {
        expect(
            classify({ accounts: [watchAccount('watch')] }).keylessAccountIds,
        ).toEqual([])
    })
})

describe('reconcileAccountsAndKeys', () => {
    let events: MigrationOutcomeEvent[]

    const offeredFor = (id: string) =>
        accountOf(`found-${id}`, id) as WalletAccount

    beforeEach(async () => {
        events = []
        setMigrationOutcomeSink(event => events.push(event))
        vi.clearAllMocks()
        kms.provisional = []
        writeBlocked.value = false
        kms.removeKeyTree.mockResolvedValue(undefined)
        sweep.mockResolvedValue(undefined)
        setKeystore(['seed'], ['key-a', 'seed'])
        // The store waits for its first read, which the app triggers at boot.
        await rehydrateAccountsStore()
        useAccountsStore.setState({
            accounts: [accountOf('a', 'key-a')],
            preservedRecords: [],
        })
        useAccountRemovalTombstoneStore.setState({ tombstones: [] })
        useAccountRecoveryStore.getState().resetState()
        vi.mocked(buildFoundAccounts).mockImplementation(
            ({ unreferencedKeys }) =>
                unreferencedKeys.map(key => offeredFor(key.id)),
        )
        vi.mocked(getProvider().key.store.remove).mockImplementation(
            async id => {
                getKeystoreStore().state.keys =
                    getKeystoreStore().state.keys.filter(
                        key => key.id !== id,
                    ) as never
            },
        )
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
    })

    const eventsFor = (id: string) =>
        events.filter(event => event.migrationId === id)

    test('offers the keys no account holds and reports a count of them', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'], ['raw-2'])

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result?.foundAccounts).toHaveLength(2)
        expect(useAccountRecoveryStore.getState().foundAccounts).toHaveLength(2)
        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile-found-keys',
                operation: 'run',
                outcome: 'applied',
                counts: { seen: 2, failed: 2 },
                accounts: { 'single-key': 2 },
            },
        ])
    })

    test('records the accounts whose key is gone and reports a count of them', async () => {
        useAccountsStore.setState({
            accounts: [accountOf('a', 'key-a'), accountOf('lost', 'key-lost')],
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result?.keylessAccountIds).toEqual(['lost'])
        expect(useAccountRecoveryStore.getState().keylessAccountIds).toEqual([
            'lost',
        ])
        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile-keyless-records',
                operation: 'run',
                outcome: 'applied',
                counts: { seen: 1, failed: 1 },
                accounts: { 'single-key': 1 },
            },
        ])
    })

    test('reports nothing when the accounts and the keystore agree', async () => {
        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result).toEqual({
            foundAccounts: [],
            keylessAccountIds: [],
            finishedRemovalCount: 0,
        })
        expect(events).toEqual([])
    })

    test('puts no address, name or key id in any event', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountsStore.setState({
            accounts: [accountOf('a', 'key-a'), accountOf('lost', 'key-lost')],
        })
        useAccountRemovalTombstoneStore.setState({
            tombstones: [{ accountId: 'x', keyIds: ['raw-1'], seedIds: [] }],
        })

        await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })

        const serialised = JSON.stringify(events)
        expect(events.length).toBeGreaterThan(0)
        for (const secret of [
            'ADDR-SECRET',
            'Name ',
            'key-a',
            'raw-1',
            'lost',
        ]) {
            expect(serialised).not.toContain(secret)
        }
    })

    test('finishes an interrupted removal through the gate and never offers its key', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountRemovalTombstoneStore.setState({
            tombstones: [{ accountId: 'x', keyIds: ['raw-1'], seedIds: [] }],
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(keyIds()).toEqual(['seed', 'key-a'])
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
        expect(result).toMatchObject({
            foundAccounts: [],
            finishedRemovalCount: 1,
        })
        expect(eventsFor('keystore-maintenance/reconcile-removals')).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile-removals',
                operation: 'delete',
                outcome: 'applied',
            },
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile-removals',
                operation: 'run',
                outcome: 'applied',
                counts: { seen: 1, changed: 1 },
            },
        ])
    })

    test('keeps a tombstone whose delete failed and still does not offer its key', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountRemovalTombstoneStore.setState({
            tombstones: [{ accountId: 'x', keyIds: ['raw-1'], seedIds: [] }],
        })
        vi.mocked(getProvider().key.store.remove).mockRejectedValue(
            new Error('keystore busy'),
        )

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(
            useAccountRemovalTombstoneStore.getState().tombstones,
        ).toHaveLength(1)
        expect(result?.foundAccounts).toEqual([])
        expect(result?.finishedRemovalCount).toBe(0)
        expect(eventsFor('keystore-maintenance/reconcile-removals')).toEqual([
            expect.objectContaining({
                operation: 'delete',
                outcome: 'failed',
                reason: 'write-failed',
            }),
        ])
    })

    test('defers while the accounts store could not be read in full', async () => {
        writeBlocked.value = true

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result).toBeUndefined()
        expect(buildFoundAccounts).not.toHaveBeenCalled()
        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile',
                operation: 'run',
                outcome: 'deferred',
                reason: 'not-hydrated',
            },
        ])
    })

    test('defers while the removal tombstones could not be read, offering nothing', async () => {
        setKeystore(['seed'], ['raw-1'])
        const getItem = vi
            .spyOn(getProvider().keyValueStorage, 'getItem')
            .mockImplementationOnce(() => {
                throw new Error('storage offline')
            })
        await useAccountRemovalTombstoneStore.persist.rehydrate()

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result).toBeUndefined()
        expect(buildFoundAccounts).not.toHaveBeenCalled()
        expect(eventsFor('keystore-maintenance/reconcile')).toEqual([
            expect.objectContaining({
                outcome: 'deferred',
                reason: 'not-hydrated',
            }),
        ])
        getItem.mockRestore()
        await useAccountRemovalTombstoneStore.persist.rehydrate()
    })

    test('defers while the accounts store has not hydrated', async () => {
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(false)

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result).toBeUndefined()
        expect(eventsFor('keystore-maintenance/reconcile')).toEqual([
            expect.objectContaining({
                outcome: 'deferred',
                reason: 'not-hydrated',
            }),
        ])
    })

    test('defers while keystore records could not be decoded, deleting nothing', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountRemovalTombstoneStore.setState({
            tombstones: [{ accountId: 'x', keyIds: ['raw-1'], seedIds: [] }],
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 1,
        })

        expect(result).toBeUndefined()
        expect(getProvider().key.store.remove).not.toHaveBeenCalled()
        expect(buildFoundAccounts).not.toHaveBeenCalled()
        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile',
                operation: 'run',
                outcome: 'deferred',
                reason: 'corrupt',
            },
        ])
    })

    test('resolves undefined and reports a failure when the pass throws', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        vi.mocked(buildFoundAccounts).mockImplementation(() => {
            throw new Error('ADDR-SECRET exploded')
        })

        await expect(
            reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 }),
        ).resolves.toBeUndefined()

        expect(events).toEqual([
            {
                mechanism: 'keystore',
                migrationId: 'keystore-maintenance/reconcile',
                operation: 'run',
                outcome: 'failed',
                reason: 'threw',
            },
        ])
    })

    test('removes the abandoned seeds before judging which keys are unused', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['abandoned'])
        sweep.mockImplementation(async remove => {
            await remove('abandoned')
            setKeystore(['seed'], ['key-a', 'seed'])
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(kms.removeKeyTree).toHaveBeenCalledExactlyOnceWith(
            'abandoned',
            expect.any(Function),
        )
        expect(result?.foundAccounts).toEqual([])
    })

    test('sweeps only after the interrupted removals are finished', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountRemovalTombstoneStore.setState({
            tombstones: [{ accountId: 'x', keyIds: ['raw-1'], seedIds: [] }],
        })
        let keysAtSweep: string[] = []
        sweep.mockImplementation(async () => {
            keysAtSweep = keyIds()
        })

        await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })

        expect(keysAtSweep).toEqual(['seed', 'key-a'])
    })

    test.each([
        ['the accounts store cannot be trusted', true, 0],
        ['keystore records could not be decoded', false, 1],
    ])('sweeps nothing while %s', async (_label, isBlocked, count) => {
        writeBlocked.value = isBlocked

        await reconcileAccountsAndKeys({ undecodableKeyRecordCount: count })

        expect(sweep).not.toHaveBeenCalled()
    })

    test('still reconciles when the sweep fails', async () => {
        sweep.mockRejectedValue(new Error('keystore busy'))
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result?.foundAccounts).toHaveLength(1)
    })

    test('does not offer a key a preserved record still names', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        useAccountsStore.setState({
            preservedRecords: [
                {
                    raw: JSON.stringify({ keyPairId: 'raw-1' }),
                    storedVersion: 6,
                    reason: 'unreadable',
                } as PreservedAccountRecord,
            ],
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result?.foundAccounts).toEqual([])
    })

    test('still offers keys, with no names, when the quarantine cannot be read', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
        const storage = getProvider().keyValueStorage
        const read = storage.getItem
        vi.spyOn(storage, 'getItem').mockImplementation(key => {
            if (key === quarantineKeyFor('accounts-store')) {
                throw new Error('unavailable')
            }
            return read(key)
        })

        const result = await reconcileAccountsAndKeys({
            undecodableKeyRecordCount: 0,
        })

        expect(result?.foundAccounts).toHaveLength(1)
        expect(vi.mocked(buildFoundAccounts).mock.calls[0][0].names.size).toBe(
            0,
        )
    })

    describe('after the user declined the offer', () => {
        const NOW = 1_800_000_000_000
        const offeredIds = () =>
            useAccountRecoveryStore.getState().foundAccounts.map(({ id }) => id)

        beforeEach(() => {
            vi.useFakeTimers({ now: NOW })
            useFoundAccountDeclinesStore.getState().resetState()
        })

        afterEach(() => {
            vi.useRealTimers()
        })

        test('does not offer a snoozed account until the snooze has passed', async () => {
            setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
            useFoundAccountDeclinesStore
                .getState()
                .declineKeys(['raw-1'], NOW + 1000)

            await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })
            expect(offeredIds()).toEqual([])

            vi.setSystemTime(NOW + 1000)
            await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })
            expect(offeredIds()).toEqual(['found-raw-1'])
        })

        test('never offers an account declined for good, but offers a key found since', async () => {
            setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'], ['raw-2'])
            useFoundAccountDeclinesStore.getState().declineKeys(['raw-1'], null)

            vi.setSystemTime(NOW + 365 * 24 * 60 * 60 * 1000)
            await reconcileAccountsAndKeys({ undecodableKeyRecordCount: 0 })

            expect(offeredIds()).toEqual(['found-raw-2'])
        })

        test('still reports and returns a declined account as found', async () => {
            setKeystore(['seed'], ['key-a', 'seed'], ['raw-1'])
            useFoundAccountDeclinesStore.getState().declineKeys(['raw-1'], null)

            const result = await reconcileAccountsAndKeys({
                undecodableKeyRecordCount: 0,
            })

            expect(result?.foundAccounts.map(({ id }) => id)).toEqual([
                'found-raw-1',
            ])
            expect(
                eventsFor('keystore-maintenance/reconcile-found-keys'),
            ).toHaveLength(1)
            expect(keyIds()).toContain('raw-1')
        })
    })
})
