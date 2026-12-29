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

import { beforeEach, describe, expect, it, vi } from 'vitest'

const fetchManifest = vi.fn()
const fetchDelta = vi.fn()
const readItems = vi.fn()
const batchUpsertItems = vi.fn()
const deleteItem = vi.fn()
vi.mock('../../api', async importOriginal => ({
    ...(await importOriginal<object>()),
    fetchManifest: (...a: unknown[]) => fetchManifest(...a),
    fetchDelta: (...a: unknown[]) => fetchDelta(...a),
    readItems: (...a: unknown[]) => readItems(...a),
    batchUpsertItems: (...a: unknown[]) => batchUpsertItems(...a),
    deleteItem: (...a: unknown[]) => deleteItem(...a),
}))

const isAccountsListTrusted = vi.hoisted(() => vi.fn(() => true))
vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<object>()),
    isAccountsStoreTrustedForDeletion: isAccountsListTrusted,
}))

import { type WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Contact } from '@perawallet/wallet-core-contacts'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { logger, PeraNetworkError } from '@perawallet/wallet-core-shared'
import { FromSeqTooOldError, UpsertResult } from '../../api'
import {
    decryptItemPayload,
    encryptItemPayload,
} from '../../crypto/itemPayload'
import { createItemKeyHasher } from '../../crypto/itemKeyHash'
import {
    BackupAccountType,
    BackupItemStatus,
    BackupItemType,
    DeltaOperation,
    accountRecordItemKey,
    accountItemKey,
    contactItemKey,
    contactRecordItemKey,
    createEmptySyncState,
    isAddressBackedUp,
    passkeyItemKey,
    passkeySecretsItemKey,
    secretsItemKey,
    settingsItemKey,
    SETTINGS_ITEM_ID,
    type AccountRecordPayload,
    type BackupItemKind,
    type SyncState,
} from '../../models'
import { reconcileSettings } from '../reconcileSettings'
import { buildAccountRecord } from '../serializeAccountItems'
import { serializeAccountForBackup } from '../serializeAccountForBackup'
import { itemContentHash } from '../itemContentHash'
import { MAX_IMPORT_ATTEMPTS } from '../importRetry'
import { pullBackupDeltas } from '../pullBackupDeltas'
import { markAccountForBackup, keepAccountInBackup } from '../reviewActions'
import { syncBackup } from '../syncBackup'
import type { SyncEngineDeps } from '../types'
import { BackupPushIncompleteError, BackupSyncAbortedError } from '../types'
import { TEST_SETTINGS } from './testSettings'
import {
    FakeBackupKinds,
    registerFakeBackupAdapter,
} from '../../../__tests__/fakeBackupAdapter'
import {
    registerAlgorandAccountsAdapter,
    registerEthereumAccountsAdapter,
    registerEthereumBackupChain,
} from '../../../__tests__/backupChainFixtures'

const hashAddress = createItemKeyHasher(new Uint8Array(32).fill(1))
const recordKey = (address: string) =>
    accountRecordItemKey(hashAddress(address))
const contactKey = (address: string) => contactItemKey(hashAddress(address))
const contactRecordKey = (id: string) => contactRecordItemKey(hashAddress(id))
const settingsKey = settingsItemKey(hashAddress(SETTINGS_ITEM_ID))

/** Settings the server already holds, so they add no push of their own. */
const withSyncedSettings = (state: SyncState): SyncState => {
    const next = reconcileSettings(state, settingsKey, TEST_SETTINGS, 1)
    next.items[settingsKey] = {
        ...next.items[settingsKey],
        isDirty: false,
        knownVer: 1,
        baseVer: 1,
        lastRemoteHash: 's',
    }
    // Algorand is always readable here, so a state that predates the check
    // would replay every record on its first sync.
    next.readableChains ??= ['algorand']
    return next
}

const encryptionKey = new Uint8Array(32).fill(7)
const watch: WalletAccount = {
    id: '1',
    custody: { kind: 'watch' },
    name: 'Watcher',
    chains: { algorand: { address: 'W' } },
}
// Built when asked: the chain and adapter registries are filled per test.
const watchRecordHash = () =>
    itemContentHash(
        recordKey('W'),
        buildAccountRecord(watch, { updatedAt: 1 }) as Record<string, unknown>,
    )
const serialize = (a: WalletAccount) =>
    serializeAccountForBackup(a, {
        chainId: 'algorand',
        updatedAt: 1,
        hashAddress,
    })

// The scope chain counts as backed up only with its accounts adapter.
registerAlgorandAccountsAdapter()

const deps = () => ({
    backupId: 'b',
    deviceId: 'dev',
    encryptionKey,
    hashAddress,
    listAccounts: () => [watch],
    listContacts: () => [],
    isAborted: () => false,
    serializeAccount: serialize,
    importAccounts: vi.fn(async () => ({
        imported: 0,
        skippedDuplicate: 0,
        failed: [],
    })),
    importContacts: vi.fn(async () => ({ imported: 0, failed: [] })),
    getSettings: () => TEST_SETTINGS,
    importSettings: vi.fn(),
    listPasskeys: async () => [],
    importPasskeys: async () => ({ imported: 0, skipped: [], failed: [] }),
})

describe('syncBackup', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        registerFakeBackupAdapter()
    })

    it('hands over an offline edit stamped, and leaves out an item the backup never took', async () => {
        fetchManifest.mockRejectedValue(new Error('offline'))
        const known = {
            ...withSyncedSettings(createEmptySyncState('b')),
            items: {
                [recordKey('W')]: {
                    type: BackupItemType.ACCOUNT,
                    knownVer: 3,
                    baseVer: 3,
                    isDirty: false,
                    status: BackupItemStatus.ACTIVE,
                    lastRemoteHash: 'r',
                    localContentHash: 'before the edit',
                },
            },
        }
        const added = {
            ...watch,
            id: '2',
            chains: { algorand: { address: 'NEW' } },
        }
        const run = async (state: SyncState, now: number) => {
            const onEditsStamped = vi.fn()
            await expect(
                syncBackup(
                    {
                        ...deps(),
                        listAccounts: () => [watch, added],
                        onEditsStamped,
                    },
                    state,
                    now,
                ),
            ).rejects.toThrow('offline')
            return onEditsStamped.mock.calls[0][0] as SyncState
        }

        const first = await run(known, 10)
        const second = await run(first, 12)

        expect(second.items[recordKey('W')]).toMatchObject({
            isDirty: true,
            localUpdatedAt: 10,
        })
        expect(second.items[recordKey('NEW')]).toBeUndefined()
    })

    it('short-circuits to UpToDate when remote hash matches and nothing is dirty', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g',
            lastSeq: 10,
            items: {},
        })
        const state = createEmptySyncState('b')
        state.lastKnownBackupHash = 'g'
        state.items[recordKey('W')] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 1,
            baseVer: 1,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'r',
            localContentHash: watchRecordHash(),
            localUpdatedAt: 1,
            address: 'W',
        }
        const next = await syncBackup(deps(), withSyncedSettings(state))
        expect(fetchDelta).not.toHaveBeenCalled()
        expect(next.lastSyncResult).toBe('SUCCESS')
    })

    describe('when an account key cannot be read', () => {
        const local: WalletAccount = {
            id: 's',
            custody: { kind: 'local', seed: null },
            chains: { algorand: { address: 'S', keyPairId: 'k' } },
        }
        const known = (items: SyncState['items'] = {}) => {
            const state = createEmptySyncState('b')
            state.items = items
            state.lastKnownBackupHash = 'g'
            state.lastSyncedAt = 5
            return withSyncedSettings(state)
        }
        const skipping = (account: WalletAccount) => ({
            ...deps(),
            listAccounts: () => [account],
            serializeAccount: async () => null,
        })
        const manifest = (backupGlobalHash: string) =>
            fetchManifest.mockResolvedValue({
                backupGlobalHash,
                lastSeq: 0,
                items: {},
            })

        it.each([
            ['nothing changed', 'g'],
            ['the backup changed', 'g2'],
        ])('ends incomplete when %s', async (_name, hash) => {
            manifest(hash)
            fetchDelta.mockResolvedValue([])

            const next = await syncBackup(skipping(local), known(), 10)

            expect(next.lastSyncResult).toBe('INCOMPLETE')
            expect(next.lastSyncedAt).toBe(5)
            expect(isAddressBackedUp(next, 'S')).toBe(false)
        })

        const held = () => ({
            type: BackupItemType.ACCOUNT,
            knownVer: 1,
            baseVer: 1,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'r',
            localContentHash: 'h',
            localUpdatedAt: 1,
            address: 'S',
        })
        const record = {
            ...held(),
            addresses: ['S'],
            record: {
                formatVersion: 2,
                customName: null,
                updatedAt: 1,
                chains: [
                    {
                        chain: 'algorand',
                        type: FakeBackupKinds.standalone,
                        address: 'S',
                    },
                ],
            },
        }
        const RECORD = recordKey('S')
        const SECRET = secretsItemKey(hashAddress('S'))
        const LEGACY = accountItemKey(hashAddress('S'))
        const gone = { status: BackupItemStatus.IGNORED }

        it.each<[string, SyncState['items'], string]>([
            [
                'the backup already holds it',
                { [RECORD]: record, [SECRET]: held() },
                'SUCCESS',
            ],
            [
                'the user left it out',
                { [RECORD]: { ...record, ...gone } },
                'SUCCESS',
            ],
            [
                'it was deleted elsewhere before it was imported here',
                { [RECORD]: { ...record, ...gone, heldChains: [] } },
                'INCOMPLETE',
            ],
            [
                'the user left it out before records existed',
                { [LEGACY]: { ...held(), ...gone } },
                'SUCCESS',
            ],
            [
                'the backup holds it without its secret',
                { [RECORD]: record },
                'INCOMPLETE',
            ],
            [
                'only its old legacy item is gone',
                { [LEGACY]: { ...held(), ...gone }, [RECORD]: record },
                'INCOMPLETE',
            ],
        ])('judges the backup when %s', async (_name, items, result) => {
            for (const hash of ['g', 'g2']) {
                manifest(hash)
                fetchDelta.mockResolvedValue([])

                const next = await syncBackup(
                    skipping(local),
                    known({ ...items }),
                    10,
                )

                expect(next.lastSyncResult).toBe(result)
                expect(next.lastSyncedAt).toBe(result === 'SUCCESS' ? 10 : 5)
            }
        })

        it('succeeds for a joint account stored without its parameters', async () => {
            manifest('g')

            const next = await syncBackup(
                skipping({ ...local, custody: { kind: 'multisig' } }),
                known(),
                10,
            )

            expect(next.lastSyncResult).toBe('SUCCESS')
            expect(next.lastSyncedAt).toBe(10)
        })

        it('succeeds when the account is on no chain the backup carries', async () => {
            manifest('g')

            const next = await syncBackup(
                skipping({ ...local, chains: {} }),
                known(),
                10,
            )

            expect(next.lastSyncResult).toBe('SUCCESS')
        })

        it.each(['INCOMPLETE', 'FAILED'] as const)(
            'stays %s after a pull, which reads no key',
            async result => {
                manifest('g2')
                fetchDelta.mockResolvedValue([])

                const next = await pullBackupDeltas(
                    deps(),
                    { ...known(), lastSyncResult: result },
                    10,
                )

                expect(next.lastSyncResult).toBe(result)
                expect(next.lastSyncedAt).toBe(5)
            },
        )
    })

    // Retention pruned past this device's cursor. The manifest is the only
    // description of the backup left, so the sync has to converge on it instead
    // of failing here forever.
    it('rebuilds from the manifest when the cursor has been pruned', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g',
            lastSeq: 100,
            items: {
                [recordKey('W')]: {
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 'r',
                    lastSeq: 97,
                },
                [settingsKey]: {
                    type: BackupItemType.SETTINGS,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 's',
                    lastSeq: 98,
                },
            },
        })
        fetchDelta.mockRejectedValueOnce(new FromSeqTooOldError(3))
        const state = createEmptySyncState('b')
        state.lastSyncedSeq = 3
        state.lastKnownBackupHash = 'stale'
        state.items[recordKey('W')] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 1,
            baseVer: 1,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'r',
            localContentHash: watchRecordHash(),
            localUpdatedAt: 1,
            address: 'W',
        }

        const next = await syncBackup(deps(), withSyncedSettings(state))

        expect(next.lastSyncResult).toBe('SUCCESS')
        expect(next.lastSyncedSeq).toBe(100)
        expect(next.lastKnownBackupHash).toBe('g')
        expect(readItems).not.toHaveBeenCalled()
        expect(batchUpsertItems).not.toHaveBeenCalled()
    })

    describe('with a seq past the manifest', () => {
        const synced = (lastSyncedSeq: number): SyncState => {
            const state = createEmptySyncState('b')
            state.lastSyncedSeq = lastSyncedSeq
            state.lastKnownBackupHash = 'g'
            state.items[recordKey('W')] = {
                type: BackupItemType.ACCOUNT,
                knownVer: 1,
                baseVer: 1,
                isDirty: false,
                status: BackupItemStatus.ACTIVE,
                lastRemoteHash: 'r',
                localContentHash: watchRecordHash(),
                localUpdatedAt: 1,
                address: 'W',
            }
            return withSyncedSettings(state)
        }
        const manifestWith = (items = {}) => ({
            backupGlobalHash: 'g',
            lastSeq: 100,
            items: {
                [recordKey('W')]: {
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 'r',
                    lastSeq: 90,
                },
                [settingsKey]: {
                    type: BackupItemType.SETTINGS,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 's',
                    lastSeq: 91,
                },
                ...items,
            },
        })

        it('does not store it as the cursor', async () => {
            fetchManifest.mockResolvedValue({
                ...manifestWith(),
                backupGlobalHash: 'g2',
            })
            fetchDelta.mockResolvedValue([
                {
                    seq: Number.MAX_SAFE_INTEGER,
                    key: recordKey('Y'),
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'y',
                },
            ])
            readItems.mockResolvedValue([])

            const next = await syncBackup(deps(), synced(50))

            expect(next.lastSyncedSeq).toBe(100)
        })

        it('rebuilds an ahead cursor without replaying unread records at the old sequence', async () => {
            const unreadKey = recordKey('Y')
            const state = synced(Number.MAX_SAFE_INTEGER)
            state.items[unreadKey] = {
                type: BackupItemType.ACCOUNT,
                knownVer: 1,
                baseVer: 1,
                isDirty: false,
                status: BackupItemStatus.ACTIVE,
                lastRemoteHash: 'previous-y',
                localContentHash: null,
                localUpdatedAt: null,
                address: 'Y',
                importFailures: 1,
            }
            fetchManifest.mockResolvedValue(
                manifestWith({
                    [unreadKey]: {
                        type: BackupItemType.ACCOUNT,
                        ver: 2,
                        status: BackupItemStatus.ACTIVE,
                        hash: 'y',
                        lastSeq: 95,
                    },
                }),
            )
            readItems.mockResolvedValue([])

            const next = await syncBackup(deps(), state)

            expect(fetchDelta).not.toHaveBeenCalled()
            expect(readItems).toHaveBeenCalledExactlyOnceWith('b', 'dev', [
                unreadKey,
            ])
            expect(next.items[unreadKey]).toMatchObject({
                knownVer: 2,
                lastRemoteHash: 'y',
            })
            expect(next.lastSyncedSeq).toBe(100)
            expect(next.lastSyncResult).toBe('SUCCESS')
        })

        it('treats a tracked account the manifest no longer lists as deleted, and leaves it not backed up', async () => {
            const manifest = manifestWith()
            delete manifest.items[recordKey('W')]
            fetchManifest.mockResolvedValue(manifest)

            const next = await syncBackup(deps(), synced(102))

            expect(fetchDelta).not.toHaveBeenCalled()
            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[recordKey('W')]?.status).toBe(
                BackupItemStatus.IGNORED,
            )
            expect(isAddressBackedUp(next, 'W')).toBe(false)
            expect(next.lastSyncedSeq).toBe(100)
        })
    })

    it('pulls deltas and pushes the new local account on a first sync', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g2',
            lastSeq: 0,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                {
                    key: recordKey('W'),
                    result: UpsertResult.OK,
                    new_ver: 1,
                    seq: 1,
                },
            ],
        })
        const next = await syncBackup(deps(), createEmptySyncState('b'))
        expect(batchUpsertItems).toHaveBeenCalledTimes(1)
        expect(next.items[recordKey('W')]).toMatchObject({
            isDirty: false,
            knownVer: 1,
        })
        expect(next.lastKnownBackupHash).toBe('g2')
        expect(next.lastSyncResult).toBe('SUCCESS')
    })

    it('pushes local items when the backup has no manifest yet', async () => {
        fetchManifest.mockRejectedValue(
            new PeraNetworkError('client', { status: 404 }),
        )
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                {
                    key: recordKey('W'),
                    result: UpsertResult.OK,
                    new_ver: 1,
                    seq: 1,
                },
            ],
        })

        const warn = vi.spyOn(logger, 'warn')

        const next = await syncBackup(deps(), createEmptySyncState('b'))

        expect(batchUpsertItems).toHaveBeenCalledTimes(1)
        expect(next.lastKnownBackupHash).toBeNull()
        expect(next.lastSyncedSeq).toBe(1)
        expect(next.lastSyncResult).toBe('SUCCESS')
        // Reporting SUCCESS on a missing manifest is only correct once; a 404
        // that keeps repeating disables the short-circuit and must be visible.
        expect(warn).toHaveBeenCalledWith(
            'backup sync: no manifest, treating backup as empty',
        )
    })

    it('treats an un-normalized 404 as an empty backup too', async () => {
        fetchManifest.mockRejectedValue({ response: { status: 404 } })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({ results: [] })

        const next = await syncBackup(deps(), createEmptySyncState('b'))

        expect(next.lastSyncResult).toBe('SUCCESS')
    })

    it('records FAILED when the manifest fetch throws', async () => {
        fetchManifest.mockRejectedValue(new Error('network'))
        await expect(
            syncBackup(deps(), createEmptySyncState('b')),
        ).rejects.toThrow('network')
    })

    it('does NOT delete a synced account when its serialization fails', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g3',
            lastSeq: 5,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        const state = createEmptySyncState('b')
        state.readableChains = ['algorand']
        state.items[recordKey('W')] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 1,
            baseVer: 1,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'r',
            localContentHash: 'previously-synced',
            localUpdatedAt: null,
            address: 'W',
        }

        const next = await syncBackup(
            { ...deps(), serializeAccount: async () => null },
            state,
        )

        expect(deleteItem).not.toHaveBeenCalled()
        expect(next.items[recordKey('W')].pendingDelete).toBeUndefined()
    })

    it('refuses to sync a backup still keyed by plaintext address', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g4',
            lastSeq: 4,
            items: {
                'accounts/W': {
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 'r',
                    lastSeq: 4,
                },
            },
        })
        fetchDelta.mockResolvedValue([])

        const warn = vi.spyOn(logger, 'warn')

        const next = await syncBackup(deps(), createEmptySyncState('b'))

        expect(next.lastSyncResult).toBe('FAILED')
        expect(batchUpsertItems).not.toHaveBeenCalled()
        expect(deleteItem).not.toHaveBeenCalled()
        expect(readItems).not.toHaveBeenCalled()
        // Keeping the reconciled state would leave the local accounts tracked
        // as pending work forever, disabling the manifest short-circuit.
        expect(next.items).toEqual({})
        expect(warn).toHaveBeenCalledWith(
            'syncBackup: backup uses legacy address keys, refusing to sync',
            { legacyKeyCount: 1 },
        )
    })

    it('still syncs a manifest whose keys are all hashed', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g5',
            lastSeq: 1,
            items: {
                [recordKey('W')]: {
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    hash: 'r',
                    lastSeq: 1,
                },
            },
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                {
                    key: recordKey('W'),
                    result: UpsertResult.OK,
                    new_ver: 2,
                    seq: 2,
                },
            ],
        })

        const next = await syncBackup(deps(), createEmptySyncState('b'))

        expect(next.lastSyncResult).toBe('SUCCESS')
        expect(batchUpsertItems).toHaveBeenCalledTimes(1)
    })

    it('stops reading account keys as soon as a stop lands', async () => {
        const second: WalletAccount = {
            ...watch,
            id: '2',
            chains: { algorand: { address: 'W2' } },
        }
        let stopped = false
        const serializeAccount = vi.fn(async (a: WalletAccount) => {
            stopped = true
            return serialize(a)
        })

        await expect(
            syncBackup(
                {
                    ...deps(),
                    listAccounts: () => [watch, second],
                    serializeAccount,
                    isAborted: () => stopped,
                },
                createEmptySyncState('b'),
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(serializeAccount).toHaveBeenCalledTimes(1)
    })

    it('drops the push when a stop lands after the accounts are serialized', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g5',
            lastSeq: 0,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        let stopped = false

        await expect(
            syncBackup(
                {
                    ...deps(),
                    serializeAccount: async (a: WalletAccount) => {
                        stopped = true
                        return serialize(a)
                    },
                    isAborted: () => stopped,
                },
                createEmptySyncState('b'),
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(batchUpsertItems).not.toHaveBeenCalled()
    })

    it('skips the passkey sweep when a stop lands after the accounts are serialized', async () => {
        let stopped = false
        const listPasskeys = vi.fn(async () => [])

        await expect(
            syncBackup(
                {
                    ...deps(),
                    serializeAccount: async (a: WalletAccount) => {
                        stopped = true
                        return serialize(a)
                    },
                    listPasskeys,
                    isAborted: () => stopped,
                },
                createEmptySyncState('b'),
            ),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(listPasskeys).not.toHaveBeenCalled()
    })

    it('imports nothing when a stop lands during the delta fetch', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g6',
            lastSeq: 1,
            items: {},
        })
        let stopped = false
        fetchDelta.mockImplementationOnce(async () => {
            stopped = true
            return [
                {
                    seq: 1,
                    key: 'accounts/R',
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'h',
                },
            ]
        })
        const stoppable = { ...deps(), isAborted: () => stopped }

        await expect(
            syncBackup(stoppable, createEmptySyncState('b')),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(readItems).not.toHaveBeenCalled()
        expect(stoppable.importAccounts).not.toHaveBeenCalled()
    })

    it('pushes local contacts alongside accounts', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g3',
            lastSeq: 0,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                {
                    key: contactRecordKey('C1'),
                    result: UpsertResult.OK,
                    new_ver: 1,
                    seq: 2,
                },
            ],
        })

        const next = await syncBackup(
            {
                ...deps(),
                listContacts: () => [
                    { id: 'C1', addresses: { algorand: 'C1' }, name: 'Alice' },
                ],
            },
            createEmptySyncState('b'),
        )

        const [, , request] = batchUpsertItems.mock.calls[0]
        expect(
            request.items.map((entry: { key: string }) => entry.key).sort(),
        ).toEqual([recordKey('W'), contactRecordKey('C1'), settingsKey].sort())
        expect(next.items[contactRecordKey('C1')]).toMatchObject({
            type: BackupItemType.CONTACT,
            isDirty: false,
            knownVer: 1,
        })
    })

    it('still pushes accounts and contacts when listPasskeys rejects', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g3',
            lastSeq: 0,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                {
                    key: recordKey('W'),
                    result: UpsertResult.OK,
                    new_ver: 1,
                    seq: 1,
                },
                {
                    key: contactRecordKey('C1'),
                    result: UpsertResult.OK,
                    new_ver: 1,
                    seq: 2,
                },
            ],
        })
        const warn = vi.spyOn(logger, 'warn')

        const next = await syncBackup(
            {
                ...deps(),
                listContacts: () => [
                    { id: 'C1', addresses: { algorand: 'C1' }, name: 'Alice' },
                ],
                listPasskeys: async () => {
                    throw new Error('KMS session denied')
                },
            },
            createEmptySyncState('b'),
        )

        const [, , request] = batchUpsertItems.mock.calls[0]
        expect(
            request.items.map((entry: { key: string }) => entry.key).sort(),
        ).toEqual([recordKey('W'), contactRecordKey('C1'), settingsKey].sort())
        expect(next.lastSyncResult).toBe('SUCCESS')
        expect(warn).toHaveBeenCalledWith(
            'syncBackup: listPasskeys failed, skipping passkeys',
            { error: 'KMS session denied' },
        )
    })

    it('pushes a credential with its secret and zeroes the key it was handed', async () => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g4',
            lastSeq: 0,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({ results: [] })
        const privateKey = new Uint8Array(32).fill(9)

        await syncBackup(
            {
                ...deps(),
                listPasskeys: async () => [
                    {
                        credentialId: 'Y3JlZC1pZA==',
                        origin: 'webauthn.io',
                        publicKeySpkiDer: 'cHVi',
                        createdAt: 1,
                        privateKey,
                    },
                ],
            },
            createEmptySyncState('b'),
        )

        const [, , request] = batchUpsertItems.mock.calls[0]
        const keys = request.items.map((entry: { key: string }) => entry.key)
        expect(keys).toEqual(
            expect.arrayContaining([
                passkeyItemKey(hashAddress('Y3JlZC1pZA==')),
                passkeySecretsItemKey(hashAddress('Y3JlZC1pZA==')),
            ]),
        )
        expect(privateKey.every(byte => byte === 0)).toBe(true)
    })
})

const encrypted = (key: string, payload: unknown) => ({
    key,
    ver: 2,
    hash: `r-${key}`,
    payload: encryptItemPayload(JSON.stringify(payload), {
        encryptionKey,
        backupId: 'b',
        key,
    }),
})

const settledRecord = (
    key: string,
    record: Record<string, unknown>,
    overrides: Partial<SyncState['items'][string]> = {},
): SyncState['items'][string] => ({
    type: BackupItemType.ACCOUNT,
    knownVer: 2,
    baseVer: 2,
    isDirty: false,
    status: BackupItemStatus.ACTIVE,
    lastRemoteHash: `r-${key}`,
    localContentHash: itemContentHash(key, record),
    localUpdatedAt: null,
    address: (record.chains as { address: string }[])[0]!.address,
    addresses: (record.chains as { address: string }[]).map(c => c.address),
    record,
    ...overrides,
})

describe('syncBackup after a chain becomes readable', () => {
    const ETH_KEY = recordKey('0xabc')
    const ethRecord = {
        formatVersion: 2,
        customName: 'Eth watch',
        updatedAt: 1,
        chains: [{ chain: 'ethereum', type: 'watch', address: '0xabc' }],
    }

    // A record this device tracked but never read.
    const stateWithUnreadItem = (readableChains?: ChainId[]): SyncState => {
        const state = createEmptySyncState('b')
        state.lastKnownBackupHash = 'g'
        state.lastSyncedSeq = 4
        if (readableChains) state.readableChains = readableChains
        state.items[ETH_KEY] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 2,
            baseVer: 2,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: `r-${ETH_KEY}`,
            localContentHash: null,
            localUpdatedAt: null,
        }
        return withSyncedSettings(state)
    }

    const syncDeps = () => ({ ...deps(), listAccounts: () => [] })

    beforeEach(() => {
        vi.clearAllMocks()
        registerEthereumAccountsAdapter()
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g',
            lastSeq: 4,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        readItems.mockResolvedValue([encrypted(ETH_KEY, ethRecord)])
    })

    it('re-reads the item it skipped and imports it, though the manifest is unchanged', async () => {
        registerEthereumBackupChain()
        const dependencies = syncDeps()

        const next = await syncBackup(dependencies, stateWithUnreadItem())

        expect(readItems).toHaveBeenCalledWith('b', 'dev', [ETH_KEY])
        expect(dependencies.importAccounts).toHaveBeenCalledWith(
            [
                expect.objectContaining({
                    address: '0xabc',
                    addressPayload: expect.objectContaining({
                        type: 'watch',
                    }),
                }),
            ],
            undefined,
            dependencies.isAborted,
        )
        expect(next.readableChains).toEqual(['algorand', 'ethereum'])
        expect(next.items[ETH_KEY]).toMatchObject({ address: '0xabc' })
    })

    it('replays a record it already read once a chain becomes readable', async () => {
        registerEthereumBackupChain()
        const state = stateWithUnreadItem(['algorand'])
        state.items[ETH_KEY] = settledRecord(ETH_KEY, ethRecord)

        await syncBackup(syncDeps(), state)

        expect(readItems).toHaveBeenCalledWith('b', 'dev', [ETH_KEY])
    })

    it('short-circuits when the readable chains are unchanged', async () => {
        registerEthereumBackupChain()

        const next = await syncBackup(
            syncDeps(),
            stateWithUnreadItem(['algorand', 'ethereum']),
        )

        expect(readItems).not.toHaveBeenCalled()
        expect(fetchDelta).not.toHaveBeenCalled()
        expect(next.lastSyncResult).toBe('SUCCESS')
    })

    it('keeps the item unread while its chain is still unreadable', async () => {
        const dependencies = syncDeps()

        const next = await syncBackup(
            dependencies,
            stateWithUnreadItem(['algorand']),
        )

        expect(readItems).not.toHaveBeenCalled()
        expect(next.readableChains).toEqual(['algorand'])
        expect(next.items[ETH_KEY]?.localContentHash).toBeNull()
    })

    it('leaves a held item for the user instead of re-reading it', async () => {
        registerEthereumBackupChain()
        const state = stateWithUnreadItem()
        state.items[ETH_KEY] = { ...state.items[ETH_KEY]!, pendingImport: true }

        await syncBackup(syncDeps(), state)

        expect(readItems).not.toHaveBeenCalled()
    })

    describe('after a failed import', () => {
        const failing = (address = '0xabc') => ({
            ...syncDeps(),
            importAccounts: vi.fn(async () => ({
                imported: 0,
                skippedDuplicate: 0,
                failed: [{ address, reason: 'keystore refused' }],
            })),
        })
        const withFailures = (importFailures: number): SyncState => {
            const state = stateWithUnreadItem(['algorand', 'ethereum'])
            state.items[ETH_KEY] = {
                ...state.items[ETH_KEY]!,
                address: '0xabc',
                importFailures,
            }
            return state
        }

        it('leaves the item unread and counts the attempt', async () => {
            registerEthereumBackupChain()

            const next = await syncBackup(failing(), stateWithUnreadItem())

            expect(next.items[ETH_KEY]).toMatchObject({
                localContentHash: null,
                importFailures: 1,
            })
        })

        it('marks the record when a chain other than its first fails', async () => {
            registerEthereumBackupChain()
            readItems.mockResolvedValue([
                encrypted(ETH_KEY, {
                    ...ethRecord,
                    chains: [
                        { chain: 'ethereum', type: 'watch', address: '0xabc' },
                        { chain: 'ethereum2', type: 'watch', address: '0xdef' },
                    ],
                }),
            ])

            const next = await syncBackup(
                failing('0xdef'),
                stateWithUnreadItem(),
            )

            expect(next.items[ETH_KEY]?.importFailures).toBe(1)
        })

        it('re-reads it on a sync whose readable chains are unchanged', async () => {
            registerEthereumBackupChain()

            const next = await syncBackup(failing(), withFailures(1))

            expect(readItems).toHaveBeenCalledWith('b', 'dev', [ETH_KEY])
            expect(next.items[ETH_KEY]?.importFailures).toBe(2)
        })

        it('stops re-reading it once the attempts run out', async () => {
            registerEthereumBackupChain()

            await syncBackup(failing(), withFailures(MAX_IMPORT_ATTEMPTS))

            expect(readItems).not.toHaveBeenCalled()
        })

        it('clears the count once the import succeeds', async () => {
            registerEthereumBackupChain()

            const next = await syncBackup(syncDeps(), withFailures(1))

            expect(next.items[ETH_KEY]?.importFailures).toBeUndefined()
            expect(next.items[ETH_KEY]?.localContentHash).not.toBeNull()
        })
    })

    describe('a record this device holds only part of', () => {
        const KEY = recordKey('W')
        const partial = {
            formatVersion: 2,
            customName: 'Watcher',
            updatedAt: 1,
            chains: [
                { chain: 'algorand', type: 'watch', address: 'W' },
                { chain: 'ethereum', type: 'watch', address: '0xabc' },
            ],
        }
        const stateWith = (importFailures: number): SyncState => {
            const state = stateWithUnreadItem(['algorand', 'ethereum'])
            delete state.items[ETH_KEY]
            state.items[KEY] = settledRecord(KEY, partial, {
                localContentHash: null,
                importFailures,
            })
            return state
        }
        const holding = () => ({
            ...deps(),
            importAccounts: vi.fn(async () => ({
                imported: 0,
                skippedDuplicate: 0,
                failed: [{ address: '0xabc', reason: 'keystore refused' }],
            })),
        })

        beforeEach(() => {
            readItems.mockResolvedValue([encrypted(KEY, partial)])
            batchUpsertItems.mockResolvedValue({
                results: [
                    { key: KEY, result: UpsertResult.OK, new_ver: 3, seq: 5 },
                ],
            })
        })

        it('stays unread and replays while its failed chain has attempts left', async () => {
            registerEthereumBackupChain()

            const next = await syncBackup(holding(), stateWith(1))

            expect(readItems).toHaveBeenCalledWith('b', 'dev', [KEY])
            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[KEY]?.importFailures).toBe(2)
        })

        it('pushes a local edit once the attempts run out', async () => {
            registerEthereumBackupChain()

            await syncBackup(
                {
                    ...holding(),
                    listAccounts: () => [{ ...watch, name: 'Renamed' }],
                },
                stateWith(MAX_IMPORT_ATTEMPTS),
            )

            const [, , request] = batchUpsertItems.mock.calls[0]
            expect(
                request.items.map((entry: { key: string }) => entry.key),
            ).toContain(KEY)
        })
    })
})

describe('syncBackup writing an account record', () => {
    const KEY = recordKey('W')

    const stateHolding = (record: Record<string, unknown>): SyncState => {
        const state = createEmptySyncState('b')
        state.lastKnownBackupHash = 'g'
        state.lastSyncedSeq = 4
        state.readableChains = ['algorand']
        state.items[KEY] = settledRecord(KEY, record)
        return withSyncedSettings(state)
    }

    const pushed = (): Record<string, unknown> => {
        const [, , request] = batchUpsertItems.mock.calls[0]
        const entry = request.items.find(
            (item: { key: string }) => item.key === KEY,
        )
        return JSON.parse(
            decryptItemPayload(entry.payload, {
                encryptionKey,
                backupId: 'b',
                key: KEY,
            }),
        )
    }

    beforeEach(() => {
        vi.clearAllMocks()
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g2',
            lastSeq: 4,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                { key: KEY, result: UpsertResult.OK, new_ver: 3, seq: 5 },
            ],
        })
    })

    it('never writes over a record a newer client wrote', async () => {
        const next = await syncBackup(
            deps(),
            stateHolding({
                formatVersion: 3,
                customName: 'Other',
                updatedAt: 1,
                chains: [{ chain: 'algorand', type: 'watch', address: 'W' }],
            }),
        )

        expect(batchUpsertItems).not.toHaveBeenCalled()
        expect(next.items[KEY]?.isDirty).toBe(false)
    })

    it('keeps a chain and a field this build does not know through a rename', async () => {
        await syncBackup(
            deps(),
            stateHolding({
                formatVersion: 2,
                customName: 'Old name',
                updatedAt: 1,
                futureField: 'kept',
                chains: [
                    { chain: 'algorand', type: 'watch', address: 'W' },
                    {
                        chain: 'solana',
                        type: 'watch',
                        address: 'S1',
                        memo: 'm',
                    },
                ],
            }),
        )

        expect(pushed()).toMatchObject({
            customName: 'Watcher',
            futureField: 'kept',
            chains: expect.arrayContaining([
                { chain: 'solana', type: 'watch', address: 'S1', memo: 'm' },
            ]),
        })
    })

    describe('when another device rewrote it in the same sync', () => {
        const before = {
            formatVersion: 2,
            customName: 'Old name',
            updatedAt: 1,
            chains: [{ chain: 'algorand', type: 'watch', address: 'W' }],
        }
        const deliver = (remote: Record<string, unknown>) => {
            fetchDelta.mockResolvedValue([
                {
                    seq: 5,
                    key: KEY,
                    type: BackupItemType.ACCOUNT,
                    ver: 3,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'r2',
                },
            ])
            readItems.mockResolvedValue([
                { ...encrypted(KEY, remote), ver: 3, hash: 'r2' },
            ])
        }

        it('pushes the local rename with the chain the other device added', async () => {
            deliver({
                ...before,
                updatedAt: 5,
                chains: [
                    { chain: 'algorand', type: 'watch', address: 'W' },
                    { chain: 'ethereum', type: 'watch', address: '0xabc' },
                ],
            })

            await syncBackup(deps(), stateHolding(before))

            expect(pushed()).toMatchObject({
                customName: 'Watcher',
                chains: [
                    { chain: 'algorand', type: 'watch', address: 'W' },
                    { chain: 'ethereum', type: 'watch', address: '0xabc' },
                ],
            })
        })

        it("drops the local edit when a newer client's record arrives", async () => {
            deliver({ ...before, formatVersion: 3, updatedAt: 5 })

            const next = await syncBackup(deps(), stateHolding(before))

            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[KEY]?.isDirty).toBe(false)
        })
    })

    it('keeps a chain the account lacks on this device', async () => {
        await syncBackup(
            deps(),
            stateHolding({
                formatVersion: 2,
                customName: 'Old name',
                updatedAt: 1,
                chains: [
                    { chain: 'algorand', type: 'watch', address: 'W' },
                    { chain: 'ethereum', type: 'watch', address: '0xabc' },
                ],
            }),
        )

        expect(pushed().chains).toEqual([
            { chain: 'algorand', type: 'watch', address: 'W' },
            { chain: 'ethereum', type: 'watch', address: '0xabc' },
        ])
    })

    it.each([
        ['tells the import which chains were turned off here', 'kept', true],
        [
            'still knows them after another device deleted the account and backed it up again',
            'reuploaded',
            true,
        ],
        [
            'still knows them after a watched account at the same address was removed',
            'watch removed',
            true,
        ],
        [
            'does not take a chain a re-added account never got back for one turned off here',
            'readded',
            undefined,
        ],
        [
            'forgets them for a removed account while the key of another cannot be read',
            'readded beside unreadable',
            undefined,
        ],
        [
            'still knows them after a sync that could not read the key of the account',
            'unreadable',
            true,
        ],
        [
            'forgets them when the account is removed after another device deleted it from the backup',
            'removed after delete',
            undefined,
        ],
    ])('%s', async (_name, history, wasHeld) => {
        registerEthereumAccountsAdapter()
        registerEthereumBackupChain()
        const record = {
            formatVersion: 2,
            customName: 'Watcher',
            updatedAt: 1,
            chains: [
                { chain: 'algorand', type: 'watch', address: 'W' },
                { chain: 'ethereum', type: 'watch', address: '0xabc' },
            ],
        }
        const bothChains = {
            ...watch,
            chains: { ...watch.chains, ethereum: { address: '0xabc' } },
        }
        const initial = stateHolding(record)
        initial.readableChains = ['algorand', 'ethereum']
        let synced = await syncBackup(
            { ...deps(), listAccounts: () => [bothChains] },
            initial,
        )
        const syncWithoutAccount = (from: SyncState) =>
            syncBackup({ ...deps(), listAccounts: () => [] }, from)
        const syncUnreadable = (from: SyncState, account: WalletAccount) =>
            syncBackup(
                {
                    ...deps(),
                    listAccounts: () => [account],
                    serializeAccount: async () => null,
                },
                from,
            )
        if (history === 'watch removed') {
            synced = keepAccountInBackup(synced, 'W')
        } else if (history === 'readded') {
            synced = await syncWithoutAccount(keepAccountInBackup(synced, 'W'))
        } else if (history === 'readded beside unreadable') {
            synced = await syncUnreadable(keepAccountInBackup(synced, 'W'), {
                ...watch,
                id: 'other',
                chains: { algorand: { address: 'OTHER' } },
            })
        } else if (history === 'unreadable') {
            synced = await syncUnreadable(synced, bothChains)
        } else if (history === 'removed after delete') {
            synced.items[KEY].status = BackupItemStatus.IGNORED
            synced = await syncWithoutAccount(synced)
            synced.items[KEY].status = BackupItemStatus.ACTIVE
        }
        // How a delete and a later upload elsewhere leave the item here.
        if (history === 'reuploaded' || history === 'removed after delete')
            synced.items[KEY].pendingImport = true
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g3',
            lastSeq: 6,
            items: {},
        })
        fetchDelta.mockResolvedValue([
            {
                seq: 6,
                key: KEY,
                type: BackupItemType.ACCOUNT,
                op: DeltaOperation.UPSERT,
                ver: 9,
                hash: 'renamed',
                status: BackupItemStatus.ACTIVE,
            },
        ])
        readItems.mockResolvedValue([
            encrypted(KEY, {
                ...record,
                customName: 'Renamed',
                updatedAt: 9e15,
            }),
        ])
        const dependencies = deps()

        await syncBackup(dependencies, synced)

        const [imported] = vi.mocked<SyncEngineDeps['importAccounts']>(
            dependencies.importAccounts,
        ).mock.calls[0]
        expect(imported.map(({ chain, wasHeld }) => [chain, wasHeld])).toEqual([
            ['algorand', true],
            ['ethereum', wasHeld],
        ])
    })

    describe('when another device enabled the same chain at another time', () => {
        const remote = {
            formatVersion: 2,
            customName: 'Watcher',
            updatedAt: 1,
            chains: [
                {
                    chain: 'algorand',
                    type: 'watch',
                    address: 'W',
                    enabledAt: 10,
                    enabledBy: 'created',
                },
            ],
        }
        const restoredHere = {
            ...watch,
            chains: {
                algorand: {
                    address: 'W',
                    enabledAt: 20,
                    enabledBy: 'restore',
                },
            },
        } as WalletAccount
        const here = () => ({ ...deps(), listAccounts: () => [restoredHere] })

        it('has nothing to push after adopting its record', async () => {
            fetchDelta.mockResolvedValueOnce([
                {
                    seq: 5,
                    key: KEY,
                    type: BackupItemType.ACCOUNT,
                    ver: 3,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'r2',
                },
            ])
            readItems.mockResolvedValueOnce([
                { ...encrypted(KEY, remote), ver: 3, hash: 'r2' },
            ])

            const adopted = await syncBackup(here(), stateHolding(remote))
            const next = await syncBackup(here(), adopted)

            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[KEY]?.isDirty).toBe(false)
        })

        it('has nothing to push over a baseline an older version hashed', async () => {
            const state = stateHolding(remote)
            state.items[KEY] = {
                ...state.items[KEY]!,
                localContentHash: 'hash-from-an-older-version',
            }

            const next = await syncBackup(here(), state)

            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[KEY]?.isDirty).toBe(false)
        })

        it('still pushes a rename made here', async () => {
            await syncBackup(
                {
                    ...here(),
                    listAccounts: () => [{ ...restoredHere, name: 'Mine' }],
                },
                stateHolding(remote),
            )

            expect(pushed()).toMatchObject({ customName: 'Mine' })
        })
    })

    describe('when it watches the address of a key account in the backup', () => {
        const keyRecord = {
            formatVersion: 2,
            customName: 'Main',
            updatedAt: 1,
            chains: [{ chain: 'algorand', type: 'algo25', address: 'W' }],
        }

        it('has nothing to push, not even its name', async () => {
            const kept = stateHolding(keyRecord)
            kept.items[KEY] = { ...kept.items[KEY]!, pendingImport: true }

            const next = await syncBackup(deps(), kept)

            expect(batchUpsertItems).not.toHaveBeenCalled()
            expect(next.items[KEY]).toMatchObject({
                pendingImport: false,
                record: { customName: 'Main', chains: keyRecord.chains },
            })
        })

        it("pushes a chain of its own under the key account's name", async () => {
            const own = { chain: 'ethereum', type: 'watch', address: '0xw' }
            const serializeAccount = async (account: WalletAccount) => {
                const serialized = (await serialize(account))!
                const payload = serialized.record
                    .payload as AccountRecordPayload
                return {
                    ...serialized,
                    record: {
                        ...serialized.record,
                        payload: {
                            ...payload,
                            chains: [...payload.chains, own],
                        },
                    },
                }
            }

            await syncBackup(
                { ...deps(), serializeAccount },
                stateHolding(keyRecord),
            )

            expect(pushed()).toMatchObject({
                customName: 'Main',
                chains: [...keyRecord.chains, own],
            })
        })

        it('settles after joining the backup', async () => {
            const joined = stateHolding(keyRecord)
            joined.items[KEY] = {
                ...joined.items[KEY]!,
                localContentHash: null,
            }

            await syncBackup(deps(), await syncBackup(deps(), joined))

            expect(pushed().chains).toEqual(keyRecord.chains)
            expect(batchUpsertItems).toHaveBeenCalledTimes(1)
        })
    })
})

describe('syncBackup writing a contact record', () => {
    const KEY = contactRecordKey('C1')
    const LEGACY_KEY = contactKey('C1')
    const alice = { id: 'C1', addresses: { algorand: 'C1' }, name: 'Alice' }

    // No local accounts, so only the contact items can move the sync.
    const contactDeps = (contacts: Contact[]) => ({
        ...deps(),
        listAccounts: () => [],
        listContacts: () => contacts,
    })

    const settledContact = (
        key: string,
        record: Record<string, unknown>,
    ): SyncState['items'][string] => ({
        ...settledRecord(key, {
            ...record,
            chains: (record.addresses as { address: string }[]).map(a => ({
                address: a.address,
            })),
        }),
        type: BackupItemType.CONTACT,
        localContentHash: itemContentHash(key, record),
        record,
    })

    const stateHolding = (
        record: Record<string, unknown> | null,
    ): SyncState => {
        const state = createEmptySyncState('b')
        state.lastKnownBackupHash = 'g'
        state.lastSyncedSeq = 4
        state.readableChains = ['algorand']
        if (record) state.items[KEY] = settledContact(KEY, record)
        return withSyncedSettings(state)
    }

    const pushedRecord = (): Record<string, unknown> => {
        const [, , request] = batchUpsertItems.mock.calls[0]
        const entry = request.items.find(
            (item: { key: string }) => item.key === KEY,
        )
        return JSON.parse(
            decryptItemPayload(entry.payload, {
                encryptionKey,
                backupId: 'b',
                key: KEY,
            }),
        )
    }

    const remoteRecord = {
        formatVersion: 1,
        id: 'C1',
        name: 'Old name',
        updatedAt: 1,
        addresses: [{ family: 'algorand', address: 'C1' }],
    }

    beforeEach(() => {
        vi.clearAllMocks()
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g2',
            lastSeq: 4,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockResolvedValue({
            results: [
                { key: KEY, result: UpsertResult.OK, new_ver: 3, seq: 5 },
            ],
        })
    })

    it('writes only records, leaving a legacy item where it was', async () => {
        const state = stateHolding(null)
        state.items[LEGACY_KEY] = {
            type: BackupItemType.CONTACT,
            knownVer: 1,
            baseVer: 1,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'legacy',
            localContentHash: null,
            localUpdatedAt: null,
            address: 'C1',
        }

        const next = await syncBackup(contactDeps([alice]), state)

        const [, , request] = batchUpsertItems.mock.calls[0]
        expect(
            request.items.map((entry: { key: string }) => entry.key),
        ).toContain(KEY)
        expect(
            request.items.map((entry: { key: string }) => entry.key),
        ).not.toContain(LEGACY_KEY)
        expect(next.items[LEGACY_KEY]).toEqual(state.items[LEGACY_KEY])
    })

    it('keeps a family this build does not know through a rename', async () => {
        await syncBackup(
            contactDeps([alice]),
            stateHolding({
                ...remoteRecord,
                futureField: 'kept',
                addresses: [
                    { family: 'algorand', address: 'C1' },
                    { family: 'solana', address: 'S1', memo: 'm' },
                ],
            }),
        )

        expect(pushedRecord()).toMatchObject({
            name: 'Alice',
            futureField: 'kept',
            addresses: [
                { family: 'algorand', address: 'C1' },
                { family: 'solana', address: 'S1', memo: 'm' },
            ],
        })
    })

    it('pushes the family a contact gained since the record was written', async () => {
        await syncBackup(
            contactDeps([
                {
                    id: 'C1',
                    addresses: { algorand: 'C1', evm: '0xC1' },
                    name: 'Old name',
                },
            ]),
            stateHolding(remoteRecord),
        )

        expect(pushedRecord().addresses).toEqual([
            { family: 'algorand', address: 'C1' },
            { family: 'evm', address: '0xC1' },
        ])
    })

    it('never writes over a record a newer client wrote', async () => {
        const next = await syncBackup(
            contactDeps([alice]),
            stateHolding({ ...remoteRecord, formatVersion: 2 }),
        )

        expect(batchUpsertItems).not.toHaveBeenCalled()
        expect(next.items[KEY]?.isDirty).toBe(false)
    })

    it("drops the local edit when a newer client's record arrives", async () => {
        fetchDelta.mockResolvedValue([
            {
                seq: 5,
                key: KEY,
                type: BackupItemType.CONTACT,
                ver: 3,
                status: BackupItemStatus.ACTIVE,
                op: DeltaOperation.UPSERT,
                hash: 'r2',
            },
        ])
        readItems.mockResolvedValue([
            {
                key: KEY,
                ver: 3,
                hash: 'r2',
                payload: encryptItemPayload(
                    JSON.stringify({
                        ...remoteRecord,
                        formatVersion: 2,
                        updatedAt: 5,
                    }),
                    { encryptionKey, backupId: 'b', key: KEY },
                ),
            },
        ])

        const next = await syncBackup(
            contactDeps([alice]),
            stateHolding(remoteRecord),
        )

        expect(batchUpsertItems).not.toHaveBeenCalled()
        expect(next.items[KEY]?.isDirty).toBe(false)
    })

    it('does not touch a record of unknown families that no local contact matches', async () => {
        const next = await syncBackup(
            contactDeps([]),
            stateHolding({
                ...remoteRecord,
                addresses: [{ family: 'solana', address: 'S1' }],
            }),
        )

        const pushedKeys = batchUpsertItems.mock.calls.flatMap(
            ([, , request]) =>
                request.items.map((entry: { key: string }) => entry.key),
        )
        expect(pushedKeys).not.toContain(KEY)
        expect(next.items[KEY]?.isDirty).toBe(false)
    })

    it('short-circuits even with a legacy item left dirty before the upgrade', async () => {
        const state = stateHolding(null)
        state.items[LEGACY_KEY] = {
            type: BackupItemType.CONTACT,
            knownVer: 1,
            baseVer: 1,
            isDirty: true,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'legacy',
            localContentHash: 'h',
            localUpdatedAt: 3,
            address: 'C1',
        }
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g',
            lastSeq: 4,
            items: {},
        })

        const next = await syncBackup(contactDeps([]), state)

        expect(fetchDelta).not.toHaveBeenCalled()
        expect(next.items[LEGACY_KEY]?.isDirty).toBe(false)
    })
})

describe('a run stopped partway through an import', () => {
    const FIRST = recordKey('W')
    const SECOND = recordKey('V')
    const CONTACT = contactRecordKey('C1')
    const account = (address: string, customName: string, updatedAt = 1) => ({
        formatVersion: 2,
        customName,
        updatedAt,
        chains: [{ chain: 'algorand', type: 'watch', address }],
    })
    const contact = (name: string, updatedAt = 1) => ({
        formatVersion: 1,
        id: 'C1',
        name,
        updatedAt,
        addresses: [{ family: 'algorand', address: 'C1' }],
    })

    const serve = (records: Record<string, Record<string, unknown>>) => {
        fetchDelta.mockResolvedValue(
            Object.entries(records).map(([key, record]) => ({
                seq: 5,
                key,
                type:
                    key === CONTACT
                        ? BackupItemType.CONTACT
                        : BackupItemType.ACCOUNT,
                ver: 2,
                status: BackupItemStatus.ACTIVE,
                op: DeltaOperation.UPSERT,
                hash: `r-${JSON.stringify(record)}`,
            })),
        )
        readItems.mockImplementation(
            async (_backup: string, _device: string, keys: string[]) =>
                keys.map(key => ({
                    ...encrypted(key, records[key]!),
                    hash: `r-${JSON.stringify(records[key])}`,
                })),
        )
    }

    const emptyState = (): SyncState => {
        const state = createEmptySyncState('b')
        state.readableChains = ['algorand']
        return withSyncedSettings(state)
    }

    const stoppedRun = async (
        run: 'sync' | 'pull',
        overrides: Record<string, unknown>,
    ): Promise<SyncState> => {
        const state = emptyState()
        let imported: SyncState['items'] = {}
        const engine = run === 'sync' ? syncBackup : pullBackupDeltas
        await expect(
            engine(
                {
                    ...deps(),
                    listAccounts: () => [],
                    onImported: items => {
                        imported = { ...imported, ...items }
                    },
                    ...overrides,
                },
                state,
            ),
        ).rejects.toThrow(BackupSyncAbortedError)
        return { ...state, items: { ...state.items, ...imported } }
    }

    const pushedKeys = () =>
        batchUpsertItems.mock.calls.flatMap(([, , request]) =>
            request.items.map((entry: { key: string }) => entry.key),
        )

    beforeEach(() => {
        vi.clearAllMocks()
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g2',
            lastSeq: 5,
            items: {},
        })
        batchUpsertItems.mockResolvedValue({ results: [] })
    })

    it.each(['sync', 'pull'] as const)(
        'takes a rename made elsewhere since the %s, and the account it had not reached',
        async run => {
            serve({
                [FIRST]: account('W', 'Watcher'),
                [SECOND]: account('V', 'Second'),
            })
            const resumed = await stoppedRun(run, {
                importAccounts: vi.fn(async accounts => {
                    throw new BackupSyncAbortedError(
                        new Map([[accounts[0].group, true]]),
                    )
                }),
            })
            expect(resumed.items[SECOND]).toBeUndefined()

            serve({
                [FIRST]: account('W', 'Renamed', 5),
                [SECOND]: account('V', 'Second'),
            })
            const next = deps()
            await syncBackup(next, resumed)

            expect(next.importAccounts).toHaveBeenCalledWith(
                [
                    expect.objectContaining({
                        address: 'W',
                        addressPayload: expect.objectContaining({
                            customName: 'Renamed',
                        }),
                    }),
                    expect.objectContaining({ address: 'V' }),
                ],
                undefined,
                next.isAborted,
            )
            expect(pushedKeys()).not.toContain(FIRST)
        },
    )

    it('reads an account that is only partly in again instead of pushing that part', async () => {
        serve({ [FIRST]: account('W', 'From backup') })
        const resumed = await stoppedRun('pull', {
            importAccounts: vi.fn(async accounts => {
                throw new BackupSyncAbortedError(
                    new Map([[accounts[0].group, false]]),
                )
            }),
        })

        const next = deps()
        await syncBackup(next, resumed)

        expect(next.importAccounts).toHaveBeenCalledOnce()
        expect(pushedKeys()).not.toContain(FIRST)
    })

    it.each(['sync', 'pull'] as const)(
        'takes a contact rename made elsewhere since the %s',
        async run => {
            serve({ [CONTACT]: contact('Alice') })
            let isStopped = false
            const resumed = await stoppedRun(run, {
                isAborted: () => isStopped,
                importContacts: vi.fn(async () => {
                    isStopped = true
                    return { imported: 1, failed: [] }
                }),
            })

            serve({ [CONTACT]: contact('Alicia', 5) })
            const next = {
                ...deps(),
                listAccounts: () => [],
                listContacts: () => [
                    { id: 'C1', addresses: { algorand: 'C1' }, name: 'Alice' },
                ],
            }
            await syncBackup(next, resumed)

            expect(next.importContacts).toHaveBeenCalledWith([
                expect.objectContaining({ name: 'Alicia' }),
            ])
            expect(pushedKeys()).not.toContain(CONTACT)
        },
    )

    it('leaves out a contact that failed to import', async () => {
        serve({ [CONTACT]: contact('Alice') })
        let isStopped = false

        const resumed = await stoppedRun('pull', {
            isAborted: () => isStopped,
            importContacts: vi.fn(async () => {
                isStopped = true
                return { imported: 0, failed: [{ id: 'C1', reason: 'full' }] }
            }),
        })

        expect(resumed.items[CONTACT]).toBeUndefined()
    })
})

describe('syncBackup for an account another device deleted from the backup', () => {
    const KEY = recordKey('S')
    const SECRET_KEY = secretsItemKey(hashAddress('S'))
    const account: WalletAccount = {
        id: 's',
        custody: { kind: 'local', seed: null },
        chains: { algorand: { address: 'S', keyPairId: 'k' } },
    }
    const syncWith = (
        state: SyncState,
        accounts: WalletAccount[],
        overrides: Partial<SyncEngineDeps> = {},
    ) =>
        syncBackup(
            {
                ...deps(),
                listAccounts: () => accounts,
                serializeAccount: a =>
                    serializeAccountForBackup(a, {
                        chainId: 'algorand',
                        updatedAt: 1,
                        hashAddress,
                        resolveMnemonic: async () => 'words',
                    }),
                ...overrides,
            },
            state,
        )
    const pushedKeys = (): string[] =>
        batchUpsertItems.mock.calls.flatMap(([, , request]) =>
            request.items.map((entry: { key: string }) => entry.key),
        )
    // As the server sends it: `ver` is the deleted item's own.
    const deliverDelete = (keys = [KEY, SECRET_KEY], ver = 1) => {
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g2',
            lastSeq: 20,
            items: {},
        })
        fetchDelta.mockResolvedValueOnce(
            keys.map((key, index) => ({
                seq: 10 + index,
                key,
                type: BackupItemType.ACCOUNT,
                ver,
                status: BackupItemStatus.IGNORED,
                op: DeltaOperation.DELETE,
                hash: null,
            })),
        )
    }
    const deletedElsewhere = async (held: WalletAccount[], keys?: string[]) => {
        const synced = await syncWith(
            withSyncedSettings(createEmptySyncState('b')),
            held,
        )
        deliverDelete(keys)
        const deleted = await syncWith(synced, held)
        batchUpsertItems.mockClear()
        expect(isAddressBackedUp(deleted, 'S')).toBe(false)
        return deleted
    }

    beforeEach(() => {
        vi.clearAllMocks()
        isAccountsListTrusted.mockReturnValue(true)
        registerFakeBackupAdapter()
        fetchManifest.mockResolvedValue({
            backupGlobalHash: 'g',
            lastSeq: 20,
            items: {},
        })
        fetchDelta.mockResolvedValue([])
        batchUpsertItems.mockImplementation(async (_b, _d, request) => ({
            results: request.items.map((entry: { key: string }) => ({
                key: entry.key,
                result: UpsertResult.OK,
                new_ver: 1,
                seq: null,
            })),
        }))
    })

    it('leaves it out of the backup while it stays on this device', async () => {
        const next = await syncWith(await deletedElsewhere([account]), [
            account,
        ])

        expect(pushedKeys()).toEqual([])
        expect(isAddressBackedUp(next, 'S')).toBe(false)
    })

    it('leaves it out when state saved before the held chains were noted has no word on it', async () => {
        const state = await deletedElsewhere([account])
        delete state.items[KEY].heldChains

        await syncWith(await syncWith(state, [account]), [account])

        expect(pushedKeys()).toEqual([])
    })

    it('leaves it out after a sync that could not read its key', async () => {
        const unread = await syncWith(
            await deletedElsewhere([account]),
            [account],
            { serializeAccount: async () => null },
        )

        await syncWith(unread, [account])

        expect(pushedKeys()).toEqual([])
    })

    it.each([
        ['removed here and imported again', [account]],
        ['imported here for the first time', []],
    ])('backs it up with its key once it is %s', async (_name, held) => {
        const gone = await syncWith(await deletedElsewhere(held), [])

        const next = await syncWith(gone, [account])

        expect(pushedKeys().toSorted()).toEqual([KEY, SECRET_KEY].toSorted())
        expect(isAddressBackedUp(next, 'S')).toBe(true)
    })

    describe('watched here, then imported from its recovery phrase', () => {
        const watched: WalletAccount = {
            id: 's',
            custody: { kind: 'watch' },
            chains: { algorand: { address: 'S' } },
        }
        const hdAccount: WalletAccount = {
            id: 's',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: { algorand: { address: 'S', keyPairId: 'k' } },
        }
        const HD_KEY = recordKey('SEED/0/0')
        const readable: Partial<SyncEngineDeps> = {
            serializeAccount: a =>
                serializeAccountForBackup(a, {
                    chainId: 'algorand',
                    updatedAt: 1,
                    hashAddress,
                    resolveHd: async () => ({
                        seedFirstDerivedAddress: 'SEED',
                        publicKeyHex: 'aa',
                        seedHex: 'bb',
                        entropyHex: 'cc',
                    }),
                }),
        }
        const unreadable: Partial<SyncEngineDeps> = {
            serializeAccount: async () => null,
        }

        it('backs up the imported account', async () => {
            const deleted = await deletedElsewhere([watched])

            const next = await syncWith(deleted, [hdAccount], readable)

            expect(pushedKeys()).toContain(HD_KEY)
            expect(next.lastSyncResult).toBe('SUCCESS')
        })

        it('ends incomplete while its key cannot be read', async () => {
            const deleted = await deletedElsewhere([watched])

            const next = await syncWith(deleted, [hdAccount], unreadable)

            expect(next.lastSyncResult).toBe('INCOMPLETE')
        })

        it('succeeds with an unreadable key once its own record was left out', async () => {
            const deleted = await syncWith(
                await deletedElsewhere([watched]),
                [hdAccount],
                readable,
            )
            deleted.items[HD_KEY] = {
                ...deleted.items[HD_KEY],
                status: BackupItemStatus.IGNORED,
            }

            const next = await syncWith(deleted, [hdAccount], unreadable)

            expect(next.lastSyncResult).toBe('SUCCESS')
        })
    })

    it('ends incomplete while its key cannot be read after it is imported again', async () => {
        const gone = await syncWith(await deletedElsewhere([account]), [])

        const next = await syncWith(gone, [account], {
            serializeAccount: async () => null,
        })

        expect(next.lastSyncResult).toBe('INCOMPLETE')
    })

    describe.each([
        ['a sync', syncWith],
        [
            'a pull',
            (state: SyncState, accounts: WalletAccount[]) =>
                pullBackupDeltas(
                    { ...deps(), listAccounts: () => accounts },
                    state,
                ),
        ],
    ])('when %s brings the deletion', (_name, bring) => {
        const backedUp = async () =>
            syncWith(withSyncedSettings(createEmptySyncState('b')), [account])

        it('backs it up when it is imported before the next sync', async () => {
            const synced = await backedUp()
            deliverDelete()
            const deleted = await bring(synced, [])
            batchUpsertItems.mockClear()

            const next = await syncWith(deleted, [account])

            expect(pushedKeys().toSorted()).toEqual(
                [KEY, SECRET_KEY].toSorted(),
            )
            expect(isAddressBackedUp(next, 'S')).toBe(true)
        })

        it('backs up one never read here when it is imported before the next sync', async () => {
            deliverDelete()
            const deleted = await bring(
                withSyncedSettings(createEmptySyncState('b')),
                [],
            )

            await syncWith(deleted, [account])

            expect(pushedKeys().toSorted()).toEqual(
                [KEY, SECRET_KEY].toSorted(),
            )
        })

        it('leaves it out while it stays on this device', async () => {
            const synced = await backedUp()
            deliverDelete()
            const deleted = await bring(synced, [account])
            batchUpsertItems.mockClear()

            await syncWith(deleted, [account])

            expect(pushedKeys()).toEqual([])
        })

        it('leaves it out when the list it was missing from had failed to load', async () => {
            const synced = await backedUp()
            deliverDelete()
            isAccountsListTrusted.mockReturnValue(false)
            const deleted = await syncWith(await bring(synced, []), [])
            isAccountsListTrusted.mockReturnValue(true)
            batchUpsertItems.mockClear()

            await syncWith(deleted, [account])

            expect(pushedKeys()).toEqual([])
        })
    })

    it('leaves it out when the list loads only after the sync has read it empty', async () => {
        const deleted = await deletedElsewhere([account])
        isAccountsListTrusted.mockReturnValue(false)
        const synced = await syncWith(deleted, [], {
            listPasskeys: async () => {
                isAccountsListTrusted.mockReturnValue(true)
                return []
            },
        })

        await syncWith(synced, [account])

        expect(pushedKeys()).toEqual([])
    })

    it('still backs it up on its return when a failed load came in between', async () => {
        const gone = await syncWith(await deletedElsewhere([account]), [])
        isAccountsListTrusted.mockReturnValue(false)
        const unloaded = await syncWith(gone, [])
        isAccountsListTrusted.mockReturnValue(true)

        await syncWith(unloaded, [account])

        expect(pushedKeys()).toContain(KEY)
    })

    it('backs it up when the sync after the import still receives the old deletion', async () => {
        const gone = await syncWith(await deletedElsewhere([account]), [])
        deliverDelete()

        const next = await syncWith(gone, [account])

        expect(pushedKeys().toSorted()).toEqual([KEY, SECRET_KEY].toSorted())
        expect(isAddressBackedUp(next, 'S')).toBe(true)
    })

    describe('deleted here by a queued retry', () => {
        const queued = async () => {
            const state = await syncWith(
                withSyncedSettings(createEmptySyncState('b')),
                [account],
            )
            batchUpsertItems.mockClear()
            for (const key of [KEY, SECRET_KEY])
                state.items[key] = { ...state.items[key], pendingDelete: true }
            deleteItem.mockResolvedValue({ seq: 21 })
            return state
        }

        it('backs it up when it is imported before the next sync', async () => {
            const deleted = await syncWith(await queued(), [])

            await syncWith(deleted, [account])

            expect(pushedKeys().toSorted()).toEqual(
                [KEY, SECRET_KEY].toSorted(),
            )
        })

        it('backs it up when the upload after the delete failed', async () => {
            const state = await queued()
            batchUpsertItems.mockRejectedValueOnce(new Error('offline'))
            const failure = await syncWith(state, [watch]).catch(error => error)
            expect(failure).toBeInstanceOf(BackupPushIncompleteError)
            batchUpsertItems.mockClear()

            await syncWith(failure.state, [watch, account])

            expect(pushedKeys()).toEqual(
                expect.arrayContaining([KEY, SECRET_KEY]),
            )
        })
    })

    describe('watched here, then imported with its key', () => {
        const watched: WalletAccount = {
            id: 's',
            custody: { kind: 'watch' },
            chains: { algorand: { address: 'S' } },
        }
        const hdAccount: WalletAccount = {
            id: 's',
            custody: {
                kind: 'local',
                seed: 'bip39',
                hd: { account: 0, keyIndex: 0 },
            },
            chains: { algorand: { address: 'S', keyPairId: 'k' } },
        }
        const HD_KEY = recordKey('SEED/0/0')
        const SEED_KEY = secretsItemKey(hashAddress('SEED'))
        const withSeed: Partial<SyncEngineDeps> = {
            serializeAccount: a =>
                serializeAccountForBackup(a, {
                    chainId: 'algorand',
                    updatedAt: 1,
                    hashAddress,
                    resolveHd: async () => ({
                        seedFirstDerivedAddress: 'SEED',
                        publicKeyHex: 'aa',
                        seedHex: 'bb',
                        entropyHex: 'cc',
                    }),
                }),
        }
        const withLegacyTombstone = (
            state: SyncState,
            accountType: BackupItemKind,
        ): SyncState => ({
            ...state,
            items: {
                ...state.items,
                [accountItemKey(hashAddress('S'))]: {
                    type: BackupItemType.ACCOUNT,
                    knownVer: 2,
                    baseVer: 2,
                    isDirty: false,
                    status: BackupItemStatus.IGNORED,
                    lastRemoteHash: null,
                    localContentHash: null,
                    localUpdatedAt: null,
                    address: 'S',
                    accountType,
                },
            },
        })

        it('leaves it out while it is still only watched', async () => {
            await syncWith(await deletedElsewhere([watched], [KEY]), [watched])

            expect(pushedKeys()).toEqual([])
        })

        it('backs up a single-key account with its key', async () => {
            const next = await syncWith(
                await deletedElsewhere([watched], [KEY]),
                [account],
            )

            expect(pushedKeys().toSorted()).toEqual(
                [KEY, SECRET_KEY].toSorted(),
            )
            expect(isAddressBackedUp(next, 'S')).toBe(true)
        })

        describe('before the deletion arrives', () => {
            const watchedBackup = () =>
                syncWith(withSyncedSettings(createEmptySyncState('b')), [
                    watched,
                ])
            const pushedRecord = () =>
                batchUpsertItems.mock.calls
                    .flatMap(([, , request]) => request.items)
                    .find((entry: { key: string }) => entry.key === KEY)

            it('backs up a single-key account with its key', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockClear()
                deliverDelete([KEY])

                const next = await syncWith(synced, [account])

                expect(pushedKeys().toSorted()).toEqual(
                    [KEY, SECRET_KEY].toSorted(),
                )
                expect(pushedRecord()).toMatchObject({ expected_ver: 0 })
                expect(isAddressBackedUp(next, 'S')).toBe(true)
            })

            it('backs it up when a pull brings the deletion after an offline sync', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockClear()
                fetchManifest.mockRejectedValueOnce(new Error('offline'))
                const onEditsStamped = vi.fn()
                await expect(
                    syncWith(synced, [account], { onEditsStamped }),
                ).rejects.toThrow('offline')
                deliverDelete([KEY])
                const pulled = await pullBackupDeltas(
                    { ...deps(), listAccounts: () => [account] },
                    onEditsStamped.mock.calls[0][0],
                )

                const next = await syncWith(pulled, [account])

                expect(isAddressBackedUp(next, 'S')).toBe(true)
            })

            it('backs it up when the deletion lands just before its upload', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockImplementationOnce(
                    async (_b, _d, request) => ({
                        results: request.items.map((entry: { key: string }) =>
                            entry.key === KEY
                                ? {
                                      key: KEY,
                                      result: UpsertResult.VERSION_CONFLICT,
                                      current_ver: 0,
                                  }
                                : {
                                      key: entry.key,
                                      result: UpsertResult.OK,
                                      new_ver: 1,
                                      seq: null,
                                  },
                        ),
                    }),
                )
                const conflicted = await syncWith(synced, [account])
                batchUpsertItems.mockClear()
                deliverDelete([KEY])
                const [deletion] = await fetchDelta()
                fetchDelta.mockResolvedValueOnce([
                    deletion,
                    // This device's own upload, sent back to it.
                    {
                        ...deletion,
                        seq: 11,
                        key: SECRET_KEY,
                        status: BackupItemStatus.ACTIVE,
                        op: DeltaOperation.UPSERT,
                        hash: 's',
                    },
                ])

                await syncWith(conflicted, [account])

                expect(pushedRecord()).toMatchObject({ expected_ver: 0 })
            })

            it('leaves it out when its upload was lost and another device then deleted it', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockResolvedValueOnce({
                    results: [
                        {
                            key: KEY,
                            result: UpsertResult.VERSION_CONFLICT,
                            current_ver: 0,
                        },
                    ],
                })
                const conflicted = await syncWith(synced, [account])
                batchUpsertItems.mockClear()
                deliverDelete()

                await syncWith(conflicted, [account])

                expect(pushedKeys()).toEqual([])
            })

            // The server sends only the last change to a key, so another
            // device's upload of the account is never seen before its delete.
            it.each([
                ['over the watch record', [KEY], 2],
                ['after deleting the watch record', [KEY, SECRET_KEY], 1],
            ])(
                'leaves it out when another device backed it up %s and deleted it',
                async (_name, keys, ver) => {
                    const synced = await watchedBackup()
                    batchUpsertItems.mockClear()
                    deliverDelete(keys, ver)

                    const next = await syncWith(synced, [account])
                    fetchDelta.mockClear()
                    const later = await syncWith(next, [account])

                    expect(pushedKeys()).toEqual([])
                    // The key held back is not work waiting to be sent.
                    expect(fetchDelta).not.toHaveBeenCalled()

                    await syncWith(markAccountForBackup(later, 'S'), [account])

                    expect(pushedKeys().toSorted()).toEqual(
                        [KEY, SECRET_KEY].toSorted(),
                    )
                },
            )

            it.each([
                ['backs it up', 'a replay', 'r1', true],
                ['leaves it out', 'a new copy', 'r2', false],
            ])(
                '%s when %s of the record came before its delete',
                async (_result, _name, hash, isBackedUp) => {
                    const synced = await watchedBackup()
                    synced.items[KEY].lastRemoteHash = 'r1'
                    synced.lastSyncedSeq = 0
                    fetchManifest.mockRejectedValueOnce(new Error('offline'))
                    const onEditsStamped = vi.fn()
                    await expect(
                        syncWith(synced, [account], { onEditsStamped }),
                    ).rejects.toThrow('offline')
                    const pull = (state: SyncState) =>
                        pullBackupDeltas(
                            { ...deps(), listAccounts: () => [account] },
                            state,
                        )
                    fetchManifest.mockResolvedValue({
                        backupGlobalHash: 'g1',
                        lastSeq: 9,
                        items: {},
                    })
                    fetchDelta.mockResolvedValueOnce([
                        {
                            seq: 9,
                            key: KEY,
                            type: BackupItemType.ACCOUNT,
                            ver: 1,
                            status: BackupItemStatus.ACTIVE,
                            op: DeltaOperation.UPSERT,
                            hash,
                        },
                    ])
                    const replayed = await pull(onEditsStamped.mock.calls[0][0])
                    deliverDelete([KEY])
                    const pulled = await pull(replayed)
                    batchUpsertItems.mockClear()

                    await syncWith(pulled, [account])

                    expect(pushedKeys().includes(KEY)).toBe(isBackedUp)
                },
            )

            it('leaves it out when another device backed it up and deleted only the record so far', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockClear()
                deliverDelete([KEY])
                const [deletion] = await fetchDelta()
                fetchDelta.mockResolvedValueOnce([
                    {
                        ...deletion,
                        seq: 9,
                        key: SECRET_KEY,
                        status: BackupItemStatus.ACTIVE,
                        op: DeltaOperation.UPSERT,
                        hash: 's',
                    },
                    deletion,
                ])

                await syncWith(synced, [account])

                // The key is the other device's to delete: it is there already.
                expect(pushedKeys()).not.toContain(KEY)
            })

            it('leaves it out when the change log no longer says what was deleted', async () => {
                const synced = await watchedBackup()
                batchUpsertItems.mockClear()
                fetchManifest.mockResolvedValue({
                    backupGlobalHash: 'g2',
                    lastSeq: 20,
                    items: {},
                })
                fetchDelta.mockRejectedValueOnce(new FromSeqTooOldError(3))

                await syncWith(synced, [account])

                expect(pushedKeys()).toEqual([])
            })

            it('leaves out a Ledger account an older client had marked as watched', async () => {
                const ledger: WalletAccount = {
                    id: 's',
                    custody: {
                        kind: 'hardware',
                        device: {
                            manufacturer: 'ledger',
                            deviceId: 'd',
                            deviceName: 'Nano',
                            transportType: 'ble',
                        },
                        accountIndex: 0,
                    },
                    chains: { algorand: { address: 'S' } },
                }
                const synced = await syncWith(
                    withSyncedSettings(createEmptySyncState('b')),
                    [ledger],
                )
                const record = synced.items[KEY].record as AccountRecordPayload
                synced.items[KEY] = {
                    ...synced.items[KEY],
                    record: {
                        ...record,
                        chains: record.chains.map(entry => ({
                            ...entry,
                            type: BackupAccountType.watch,
                        })),
                    },
                    accountType: BackupAccountType.watch,
                    localContentHash: null,
                }
                deliverDelete([KEY])
                batchUpsertItems.mockClear()

                await syncWith(synced, [ledger])

                expect(pushedKeys()).toEqual([])
            })

            it('leaves it out once the uploaded account itself is deleted', async () => {
                const uploaded = await syncWith(await watchedBackup(), [
                    account,
                ])
                deliverDelete()

                batchUpsertItems.mockClear()
                const next = await syncWith(uploaded, [
                    { ...account, name: 'Renamed' },
                ])

                expect(pushedKeys()).toEqual([])
                expect(isAddressBackedUp(next, 'S')).toBe(false)
            })

            it('leaves it out when an older client had only replaced its kind', async () => {
                const synced = await syncWith(
                    withSyncedSettings(createEmptySyncState('b')),
                    [account],
                )
                const { record, accountType } = (await watchedBackup()).items[
                    KEY
                ]
                synced.items[KEY] = {
                    ...synced.items[KEY],
                    record,
                    accountType,
                    localContentHash: null,
                }
                deliverDelete()

                batchUpsertItems.mockClear()
                const next = await syncWith(synced, [account])

                expect(pushedKeys()).toEqual([])
                expect(isAddressBackedUp(next, 'S')).toBe(false)
            })

            it('leaves out an edited account whose key was deleted first', async () => {
                const synced = await syncWith(
                    withSyncedSettings(createEmptySyncState('b')),
                    [account],
                )
                deliverDelete([SECRET_KEY])
                const keyless = await pullBackupDeltas(
                    { ...deps(), listAccounts: () => [account] },
                    synced,
                )
                deliverDelete([KEY])

                batchUpsertItems.mockClear()
                const next = await syncWith(keyless, [
                    { ...account, name: 'Renamed' },
                ])

                expect(pushedKeys()).toEqual([])
                expect(isAddressBackedUp(next, 'S')).toBe(false)
            })

            it('leaves out an edited account whose key the backup held', async () => {
                const synced = await syncWith(
                    withSyncedSettings(createEmptySyncState('b')),
                    [account],
                )
                batchUpsertItems.mockClear()
                deliverDelete()

                const next = await syncWith(synced, [
                    { ...account, name: 'Renamed' },
                ])

                expect(pushedKeys()).toEqual([])
                expect(isAddressBackedUp(next, 'S')).toBe(false)
            })
        })

        it('backs up an HD account whose watched address had a legacy item', async () => {
            const deleted = withLegacyTombstone(
                await deletedElsewhere([watched], [KEY]),
                BackupAccountType.watch,
            )

            const next = await syncWith(deleted, [hdAccount], withSeed)

            expect(pushedKeys().toSorted()).toEqual(
                [HD_KEY, SEED_KEY].toSorted(),
            )
            expect(isAddressBackedUp(next, 'S')).toBe(true)
        })

        it('leaves it out again once it is deleted with its key', async () => {
            const imported = await syncWith(
                await deletedElsewhere([watched], [KEY]),
                [account],
            )
            deliverDelete()
            const deleted = await syncWith(
                { ...imported, lastKnownBackupHash: 'g', lastSyncedSeq: 0 },
                [account],
            )
            batchUpsertItems.mockClear()

            await syncWith(deleted, [account])

            expect(isAddressBackedUp(deleted, 'S')).toBe(false)
            expect(pushedKeys()).toEqual([])
        })

        // An older client's watch account may have replaced the record's kind.
        it('leaves out a single-key account whose key was deleted too', async () => {
            await syncWith(
                await deletedElsewhere([watched], [KEY, SECRET_KEY]),
                [account],
            )

            expect(pushedKeys()).toEqual([])
        })

        it.each([
            [BackupItemStatus.IGNORED, false],
            [BackupItemStatus.ACTIVE, true],
        ])(
            'judges an HD account by its seed, %s in the backup',
            async (status, isBackedUp) => {
                const deleted = withLegacyTombstone(
                    await deletedElsewhere([watched], [KEY]),
                    BackupAccountType.watch,
                )
                deleted.items[SEED_KEY] = {
                    type: BackupItemType.ACCOUNT,
                    knownVer: 1,
                    baseVer: 1,
                    isDirty: false,
                    status,
                    lastRemoteHash: 'r',
                    localContentHash: null,
                    address: 'SEED',
                    accountType: BackupAccountType.hdSeed,
                }

                await syncWith(deleted, [hdAccount], withSeed)

                expect(pushedKeys().includes(HD_KEY)).toBe(isBackedUp)
            },
        )

        it('leaves it out when its legacy item held the key', async () => {
            const deleted = withLegacyTombstone(
                await deletedElsewhere([watched], [KEY]),
                FakeBackupKinds.standalone,
            )

            await syncWith(deleted, [account])

            expect(pushedKeys()).toEqual([])
        })
    })

    describe('deleted before records existed', () => {
        const LEGACY_KEY = accountItemKey(hashAddress('S'))
        const legacyState = () => {
            const state = withSyncedSettings(createEmptySyncState('b'))
            for (const key of [LEGACY_KEY, SECRET_KEY]) {
                state.items[key] = {
                    type: BackupItemType.ACCOUNT,
                    knownVer: 2,
                    baseVer: 2,
                    isDirty: false,
                    status: BackupItemStatus.IGNORED,
                    lastRemoteHash: null,
                    localContentHash: null,
                    localUpdatedAt: null,
                    address: 'S',
                }
            }
            return state
        }

        it('leaves it out while it stays on this device', async () => {
            await syncWith(await syncWith(legacyState(), [account]), [account])

            expect(pushedKeys()).toEqual([])
        })

        it('backs it up with its key once it is imported again', async () => {
            await syncWith(await syncWith(legacyState(), []), [account])

            expect(pushedKeys().toSorted()).toEqual(
                [KEY, SECRET_KEY].toSorted(),
            )
        })
    })
})
