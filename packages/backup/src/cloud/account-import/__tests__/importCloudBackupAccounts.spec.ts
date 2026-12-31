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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { ChainAdapterNotRegisteredError } from '@perawallet/wallet-core-chain-contract'
import { backupChainAdapters } from '../../../chain-adapter'
import { FakeBackupKinds } from '../../../__tests__/fakeBackupAdapter'
import type { PulledAccount } from '../../restore/pullBackupItems'
import { BackupSyncAbortedError } from '../../sync/types'
import { importCloudBackupAccounts } from '../importCloudBackupAccounts'
import {
    CREATED,
    createFakeImportDeps,
    hdChainEntry,
    hdSeedEntry,
    hdWalletEntry,
    held,
    isValidAddressMock,
    SCOPE,
    storeAccounts,
    watchAccount,
    watchChainEntry,
} from './fakeImportDeps'

beforeEach(() => {
    vi.clearAllMocks()
})

const mnemonicEntry = (address: string): PulledAccount => ({
    address,
    group: address,
    addressPayload: {
        type: FakeBackupKinds.standalone,
        address,
        customName: null,
    },
    secretsPayload: {
        type: FakeBackupKinds.standalone,
        mnemonic: 'abandon ability able',
        address,
    },
})

describe('importCloudBackupAccounts', () => {
    test('imports no further account once the sync is stopped', async () => {
        let isStopped = false
        const deps = createFakeImportDeps()
        vi.mocked(deps.importAccount).mockImplementation(async () => {
            isStopped = true
            return held('FIRST_ADDR', { kind: 'local', seed: null })
        })

        await expect(
            importCloudBackupAccounts(
                deps,
                [mnemonicEntry('FIRST_ADDR'), mnemonicEntry('SECOND_ADDR')],
                undefined,
                () => isStopped,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.importAccount).toHaveBeenCalledTimes(1)
    })

    test('reports the accounts a stopped import had stored, whole or in part', async () => {
        const deps = createFakeImportDeps()

        const error = await importCloudBackupAccounts(
            deps,
            [
                watchAccount('FIRST_ADDR'),
                { ...watchAccount('SECOND_ADDR'), group: 'second' },
                {
                    ...watchAccount('SECOND_EVM'),
                    group: 'second',
                    chain: 'ethereum',
                },
                watchAccount('THIRD_ADDR'),
            ],
            undefined,
            () => deps.heldAccounts().length === 2,
        ).catch((reason: unknown) => reason)

        expect(error).toBeInstanceOf(BackupSyncAbortedError)
        expect([...(error as BackupSyncAbortedError).storedGroups]).toEqual([
            ['FIRST_ADDR', true],
            ['second', false],
        ])
    })

    test('skips an already-present address as skippedDuplicate, not imported', async () => {
        const deps = createFakeImportDeps({ accounts: [held('WATCH_ADDR')] })
        const before = deps.heldAccounts()

        const summary = await importCloudBackupAccounts(deps, [
            watchAccount('WATCH_ADDR'),
        ])

        expect(summary.skippedDuplicate).toBe(1)
        expect(summary.imported).toBe(0)
        expect(deps.heldAccounts()).toBe(before)
    })

    test('counts an account another flow added while an entry was still importing as a duplicate', async () => {
        const deps = createFakeImportDeps()
        vi.mocked(deps.importAccount).mockImplementation(async () => {
            const imported = held('ALGO25_ADDR', { kind: 'local', seed: null })
            storeAccounts(imported, held('ADDED_ELSEWHERE'))
            return imported
        })

        const summary = await importCloudBackupAccounts(deps, [
            mnemonicEntry('ALGO25_ADDR'),
            watchAccount('ADDED_ELSEWHERE'),
        ])

        expect(summary).toEqual({
            imported: 1,
            skippedDuplicate: 1,
            failed: [],
        })
        expect(deps.heldAccounts()).toHaveLength(2)
    })

    test('renames an already-present account to the name the backup carries', async () => {
        const deps = createFakeImportDeps({
            accounts: [{ ...held('WATCH_ADDR'), name: 'Old' }],
        })

        const summary = await importCloudBackupAccounts(deps, [
            {
                ...watchAccount('WATCH_ADDR'),
                chain: 'algorand',
                addressPayload: {
                    type: 'watch',
                    address: 'WATCH_ADDR',
                    customName: 'New',
                },
            },
        ])

        expect(summary.skippedDuplicate).toBe(1)
        expect(deps.heldAccounts()[0].name).toBe('New')
    })

    test("keeps an already-present account's name when its record has none", async () => {
        const deps = createFakeImportDeps({
            accounts: [{ ...held('WATCH_ADDR'), name: 'Old' }],
        })
        const before = deps.heldAccounts()

        await importCloudBackupAccounts(deps, [
            { ...watchAccount('WATCH_ADDR'), chain: 'algorand' },
        ])

        expect(deps.heldAccounts()).toBe(before)
        expect(deps.heldAccounts()[0].name).toBe('Old')
    })

    test('keeps the name of an already-present account a nameless legacy item names', async () => {
        const deps = createFakeImportDeps({
            accounts: [{ ...held('WATCH_ADDR'), name: 'Old' }],
        })
        const before = deps.heldAccounts()

        await importCloudBackupAccounts(deps, [watchAccount('WATCH_ADDR')])

        expect(deps.heldAccounts()).toBe(before)
        expect(deps.heldAccounts()[0].name).toBe('Old')
    })

    test('one failing account does not abort the batch and is recorded in failed', async () => {
        const deps = createFakeImportDeps()
        // First account is a watch account with an invalid address -> throws.
        isValidAddressMock.mockImplementation(
            (addr?: string) => addr !== 'BAD_ADDR',
        )

        const summary = await importCloudBackupAccounts(deps, [
            watchAccount('BAD_ADDR'),
            watchAccount('GOOD_ADDR'),
        ])

        expect(summary.imported).toBe(1)
        expect(summary.failed).toHaveLength(1)
        expect(summary.failed[0].address).toBe('BAD_ADDR')
        expect(
            deps
                .heldAccounts()
                .some(a => a.chains.algorand?.address === 'GOOD_ADDR'),
        ).toBe(true)
    })

    test('reports progress per account, counting duplicates and failures', async () => {
        const deps = createFakeImportDeps({ accounts: [held('DUPE_ADDR')] })
        isValidAddressMock.mockImplementation(
            (addr?: string) => addr !== 'BAD_ADDR',
        )
        const onProgress = vi.fn()

        await importCloudBackupAccounts(
            deps,
            [
                watchAccount('DUPE_ADDR'),
                watchAccount('BAD_ADDR'),
                watchAccount('GOOD_ADDR'),
            ],
            onProgress,
        )

        expect(onProgress.mock.calls).toEqual([
            [0, 3],
            [1, 3],
            [2, 3],
            [3, 3],
        ])
    })

    test('reports progress per wallet account, not per chain entry or seed', async () => {
        const deps = createFakeImportDeps()
        const onProgress = vi.fn()

        await importCloudBackupAccounts(
            deps,
            [
                hdChainEntry(),
                hdSeedEntry(),
                watchChainEntry('0xwatch'),
                hdWalletEntry(),
            ],
            onProgress,
        )

        expect(onProgress.mock.calls).toEqual([
            [0, 2],
            [1, 2],
            [2, 2],
        ])
    })

    test('reports 0 of 0 and writes nothing for a backup with no accounts', async () => {
        const deps = createFakeImportDeps()
        const before = deps.heldAccounts()
        const onProgress = vi.fn()

        const summary = await importCloudBackupAccounts(deps, [], onProgress)

        expect(onProgress.mock.calls).toEqual([[0, 0]])
        expect(summary).toEqual({
            imported: 0,
            skippedDuplicate: 0,
            failed: [],
        })
        expect(deps.heldAccounts()).toBe(before)
        expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
    })

    test("restores passkey PRF roots on the scope's chain when an account came in", async () => {
        const deps = createFakeImportDeps()

        await importCloudBackupAccounts(deps, [watchAccount('WATCH_ADDR')])

        expect(deps.restorePasskeyPrfRoots).toHaveBeenCalledExactlyOnceWith(
            SCOPE.chainId,
        )
    })

    test('leaves passkey PRF roots alone when no account came in', async () => {
        const deps = createFakeImportDeps()

        await importCloudBackupAccounts(deps, [])

        expect(deps.restorePasskeyPrfRoots).not.toHaveBeenCalled()
    })

    test('with no backup adapter registered, rejects before any keystore or store write', async () => {
        const deps = createFakeImportDeps()
        const before = deps.heldAccounts()
        backupChainAdapters.reset()

        await expect(
            importCloudBackupAccounts(deps, [watchAccount('WATCH_ADDR')]),
        ).rejects.toThrow(ChainAdapterNotRegisteredError)

        expect(deps.kms.persistHDMasterKey).not.toHaveBeenCalled()
        expect(deps.importAccount).not.toHaveBeenCalled()
        expect(deps.heldAccounts()).toBe(before)
    })
})

describe('importCloudBackupAccounts restoring enablement', () => {
    const recordedWatch = (
        address: string,
        chain: string,
        enabledBy?: string,
    ): PulledAccount =>
        ({
            address,
            group: 'WALGO',
            chain,
            addressPayload: {
                type: 'watch',
                address,
                customName: null,
                ...(enabledBy ? { enabledAt: 1, enabledBy } : {}),
            },
            secretsPayload: null,
        }) as PulledAccount

    test('re-enables the chains a record carries as restored', async () => {
        const deps = createFakeImportDeps()

        await importCloudBackupAccounts(deps, [
            recordedWatch('WALGO', 'algorand', 'created'),
            recordedWatch('0xwatch', 'ethereum', 'user'),
        ])

        expect(deps.heldAccounts()).toEqual([
            expect.objectContaining({
                chains: {
                    algorand: {
                        address: 'WALGO',
                        enabledAt: expect.any(Number),
                        enabledBy: 'restore',
                    },
                    ethereum: {
                        address: '0xwatch',
                        enabledAt: expect.any(Number),
                        enabledBy: 'restore',
                    },
                },
            }),
        ])
    })

    test('restores the entries of a record written before enablement as created', async () => {
        const deps = createFakeImportDeps()

        await importCloudBackupAccounts(deps, [
            recordedWatch('WALGO', 'algorand'),
        ])

        expect(deps.heldAccounts()[0]?.chains.algorand?.enabledBy).toBe(
            CREATED.enabledBy,
        )
    })

    test('leaves an account already on the device out of the probe', async () => {
        const deps = createFakeImportDeps({
            accounts: [
                {
                    id: 'held',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'WALGO' } },
                } as WalletAccount,
            ],
        })

        const summary = await importCloudBackupAccounts(deps, [
            recordedWatch('WALGO', 'algorand', 'created'),
        ])

        expect(summary.skippedDuplicate).toBe(1)
        expect(deps.actions.discoverChains).not.toHaveBeenCalled()
    })

    test('looks for activity once per restored account, after the batch', async () => {
        const deps = createFakeImportDeps()

        await importCloudBackupAccounts(deps, [
            recordedWatch('WALGO', 'algorand', 'created'),
            recordedWatch('0xwatch', 'ethereum', 'created'),
            watchAccount('OTHER'),
        ])

        expect(
            deps.actions.discoverChains.mock.calls.map(
                ([accountId]) => accountId,
            ),
        ).toEqual(deps.heldAccounts().map(account => account.id))
    })

    test.each([
        ['between two searches', 'searches'],
        ['between two accounts', 'accounts'],
    ] as const)(
        'looks for the activity a stop %s left out on the next import',
        async (_label, after) => {
            const deps = createFakeImportDeps()
            const isStopped = () =>
                after === 'searches'
                    ? deps.actions.discoverChains.mock.calls.length > 0
                    : deps.heldAccounts().length > 0
            const pulled = [watchAccount('FIRST'), watchAccount('SECOND')]
            await importCloudBackupAccounts(
                deps,
                pulled,
                undefined,
                isStopped,
            ).catch(() => undefined)

            await importCloudBackupAccounts(deps, pulled)

            expect(
                new Set(
                    deps.actions.discoverChains.mock.calls.map(([id]) => id),
                ),
            ).toEqual(new Set(deps.heldAccounts().map(({ id }) => id)))
            expect(deps.heldAccounts()).toHaveLength(2)
        },
    )

    test('reports the import whole when a stop lands once every account is in', async () => {
        const deps = createFakeImportDeps()

        const summary = await importCloudBackupAccounts(
            deps,
            [watchAccount('FIRST'), watchAccount('SECOND')],
            undefined,
            () => deps.actions.discoverChains.mock.calls.length > 0,
        )

        expect(summary).toMatchObject({ imported: 2, failed: [] })
    })
})
