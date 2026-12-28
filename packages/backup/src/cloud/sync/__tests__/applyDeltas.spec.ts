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
import {
    BackupItemStatus,
    BackupItemType,
    DeltaOperation,
    createEmptySyncState,
    type SyncItemState,
} from '../../models'
import { registerAlgorandAccountsAdapter } from '../../../__tests__/backupChainFixtures'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { applyDeltas } from '../applyDeltas'
import { BackupSyncAbortedError } from '../types'
import { reconcileSettings } from '../reconcileSettings'
import { TEST_SETTINGS } from './testSettings'
import type { SyncState } from '../../models'
import type { ApplyDeltasDeps } from '../applyDeltas'
import type { PasskeyImportSummary } from '../types'

const encryptionKey = new Uint8Array(32).fill(7)
const baseDeps = () => ({
    backupId: 'did:pera:ADDR',
    deviceId: 'dev',
    encryptionKey,
    importAccounts: vi.fn(async () => ({
        imported: 1,
        skippedDuplicate: 0,
        failed: [],
    })),
    importContacts: vi.fn(async () => ({ imported: 1, failed: [] })),
    getSettings: () => TEST_SETTINGS,
    importSettings: vi.fn(),
    isAborted: vi.fn(() => false),
    listAccounts: vi.fn((): WalletAccount[] => []),
    importPasskeys: vi.fn(async () => ({
        imported: 0,
        skipped: [],
        failed: [],
    })),
    readItems: vi.fn(),
    decrypt: vi.fn(),
})

describe('applyDeltas', () => {
    it('imports nothing it downloaded once the sync is stopped', async () => {
        const deps = baseDeps()
        deps.readItems.mockImplementation(async () => {
            deps.isAborted.mockReturnValue(true)
            return [{ key: 'accounts/X', ver: 3, hash: 'rh', payload: 'enc' }]
        })
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'X', customName: 'N' }),
        )

        await expect(
            applyDeltas({
                state: createEmptySyncState('b'),
                deltas: [
                    {
                        seq: 5,
                        key: 'accounts/X',
                        type: BackupItemType.ACCOUNT,
                        ver: 3,
                        status: BackupItemStatus.ACTIVE,
                        op: DeltaOperation.UPSERT,
                        hash: 'rh',
                    },
                ],
                deps,
            }),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(deps.importSettings).not.toHaveBeenCalled()
    })

    it('imports a new ACTIVE account and records its remote ver/hash + content hash', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/X', ver: 3, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'X', customName: 'N' }),
        )

        const next = await applyDeltas({
            state: createEmptySyncState('b'),
            deltas: [
                {
                    seq: 5,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 3,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh',
                },
            ],
            deps,
        })

        expect(deps.importAccounts).toHaveBeenCalledTimes(1)
        expect(next.items['accounts/X']).toMatchObject({
            knownVer: 3,
            baseVer: 3,
            isDirty: false,
            lastRemoteHash: 'rh',
            localUpdatedAt: null,
        })
        expect(next.lastSyncedSeq).toBe(5)
    })

    it('marks a DELETE delta IGNORED without downloading', async () => {
        const deps = baseDeps()
        const next = await applyDeltas({
            state: createEmptySyncState('b'),
            deltas: [
                {
                    seq: 6,
                    key: 'accounts/Y',
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.DELETE,
                    hash: null,
                },
            ],
            deps,
        })
        expect(deps.readItems).not.toHaveBeenCalled()
        expect(next.items['accounts/Y']).toMatchObject({
            status: BackupItemStatus.IGNORED,
            isDirty: false,
            pendingDelete: false,
        })
    })

    it('LWW: keeps local when local edit is newer than the incoming remote', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/Z', ver: 4, hash: 'rh2', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'Z', updatedAt: 100 }),
        )
        const state = createEmptySyncState('b')
        state.items['accounts/Z'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: true,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'rh1',
            localContentHash: 'lh',
            localUpdatedAt: 200,
        }
        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 7,
                    key: 'accounts/Z',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh2',
                },
            ],
            deps,
        })
        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(next.items['accounts/Z']).toMatchObject({
            isDirty: true,
            knownVer: 4,
            baseVer: 4,
            lastRemoteHash: 'rh2',
        })
    })

    it('LWW: on a timestamp tie, remote wins (imports and clears dirty)', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/Z', ver: 4, hash: 'rh2', payload: 'enc' },
        ])
        // Remote updatedAt equals local localUpdatedAt → tie → remote wins (spec §8).
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'Z', updatedAt: 200 }),
        )
        const state = createEmptySyncState('b')
        state.items['accounts/Z'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: true,
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'rh1',
            localContentHash: 'lh',
            localUpdatedAt: 200,
        }
        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 7,
                    key: 'accounts/Z',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh2',
                },
            ],
            deps,
        })
        expect(deps.importAccounts).toHaveBeenCalledTimes(1)
        expect(next.items['accounts/Z']).toMatchObject({
            isDirty: false,
            baseVer: 4,
            localUpdatedAt: null,
        })
    })

    it('synthesizes a standalone hdSeed entry for an orphan seed secret arriving via incremental sync', async () => {
        const deps = baseDeps()
        // An orphan seed secret (its first-derived account was deleted) arrives
        // alongside a sibling HD child, but with NO matching accounts/F item.
        deps.readItems.mockResolvedValue([
            { key: 'secrets/F', ver: 1, hash: 'hF', payload: 'encF' },
            { key: 'accounts/G', ver: 1, hash: 'hG', payload: 'encG' },
        ])
        const plaintextByKey: Record<string, string> = {
            'secrets/F': JSON.stringify({
                type: 'hdSeed',
                seed: 'aa'.repeat(96),
                entropy: 'bb'.repeat(32),
                address: 'F',
            }),
            'accounts/G': JSON.stringify({
                type: 'hdWallet',
                address: 'G',
                seedFirstDerivedAddress: 'F',
                publicKey: 'cc',
                account: 0,
                change: 0,
                keyIndex: 1,
                derivationType: 9,
                customName: null,
                updatedAt: 1,
            }),
        }
        deps.decrypt.mockImplementation(
            (_payload: string, ctx: { key: string }) => plaintextByKey[ctx.key],
        )

        await applyDeltas({
            state: createEmptySyncState('b'),
            deltas: [
                {
                    seq: 10,
                    key: 'secrets/F',
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'hF',
                },
                {
                    seq: 11,
                    key: 'accounts/G',
                    type: BackupItemType.ACCOUNT,
                    ver: 1,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'hG',
                },
            ],
            deps,
        })

        // The orphan hdSeed secret must be surfaced as a standalone hdSeed entry
        // (mirroring full restore) so its sibling HD children find the seed;
        // otherwise the seed is dropped and accounts/G fails "No parent seed".
        expect(deps.importAccounts).toHaveBeenCalledTimes(1)
        expect(deps.importAccounts).toHaveBeenCalledWith(
            expect.arrayContaining([
                expect.objectContaining({
                    address: 'F',
                    addressPayload: { type: 'hdSeed', address: 'F' },
                    secretsPayload: expect.objectContaining({ type: 'hdSeed' }),
                }),
            ]),
            undefined,
            deps.isAborted,
        )
    })

    it('holds a returning account for review instead of re-importing it', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/X', ver: 4, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'X', customName: null }),
        )
        const state = createEmptySyncState('b')
        // The tombstone this device left when the user deleted the account.
        state.items['accounts/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: false,
            status: BackupItemStatus.IGNORED,
            lastRemoteHash: 'old',
            localContentHash: null,
            localUpdatedAt: null,
        }

        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 9,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh',
                },
            ],
            deps,
        })

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(next.items['accounts/X']).toMatchObject({
            status: BackupItemStatus.ACTIVE,
            pendingImport: true,
        })
    })

    // Without the cached address the row silently disappears from "Add from
    // backup".
    it('caches the address of a held account without importing it', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/X', ver: 4, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'X', customName: null }),
        )
        const state = createEmptySyncState('b')
        // Seeded from the manifest by a restore: tracked but never read.
        state.items['accounts/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: false,
            status: BackupItemStatus.IGNORED,
            lastRemoteHash: 'old',
            localContentHash: null,
            localUpdatedAt: null,
        }

        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 9,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh',
                },
            ],
            deps,
        })

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(next.items['accounts/X']).toMatchObject({
            pendingImport: true,
            address: 'X',
            accountType: 'watch',
        })
    })

    it('holds an account that now signs instead of importing it over a queued watch delete', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/X', ver: 4, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'algo25', address: 'X', customName: null }),
        )
        const state = createEmptySyncState('b')
        state.items['accounts/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: false,
            pendingDelete: true,
            pendingDeleteKinds: ['watch'],
            status: BackupItemStatus.ACTIVE,
            lastRemoteHash: 'old',
            localContentHash: 'h',
            address: 'X',
            accountType: 'watch',
        }

        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 9,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh',
                },
            ],
            deps,
        })

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(next.items['accounts/X']).toMatchObject({
            pendingImport: true,
            accountType: 'algo25',
        })
    })

    // The address record is safe to read; the secret is not.
    it('leaves a held account secrets record undownloaded', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([])
        const state = createEmptySyncState('b')
        state.items['secrets/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 3,
            baseVer: 3,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            pendingImport: true,
            lastRemoteHash: 'old',
            localContentHash: null,
            localUpdatedAt: null,
        }

        await applyDeltas({
            state,
            deltas: [
                {
                    seq: 9,
                    key: 'secrets/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 4,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh',
                },
            ],
            deps,
        })

        expect(deps.readItems).not.toHaveBeenCalled()
    })

    it('keeps an account under review across later deltas', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'accounts/X', ver: 5, hash: 'rh2', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(
            JSON.stringify({ type: 'watch', address: 'X', customName: null }),
        )
        const state = createEmptySyncState('b')
        state.items['accounts/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 4,
            baseVer: 4,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            pendingImport: true,
            lastRemoteHash: 'rh',
            localContentHash: null,
            localUpdatedAt: null,
        }

        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 10,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 5,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'rh2',
                },
            ],
            deps,
        })

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(next.items['accounts/X'].pendingImport).toBe(true)
    })

    it('drops the review flag when the backup deletes the account', async () => {
        const deps = baseDeps()
        const state = createEmptySyncState('b')
        state.items['accounts/X'] = {
            type: BackupItemType.ACCOUNT,
            knownVer: 4,
            baseVer: 4,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
            pendingImport: true,
            lastRemoteHash: 'rh',
            localContentHash: null,
            localUpdatedAt: null,
        }

        const next = await applyDeltas({
            state,
            deltas: [
                {
                    seq: 11,
                    key: 'accounts/X',
                    type: BackupItemType.ACCOUNT,
                    ver: 5,
                    status: BackupItemStatus.IGNORED,
                    op: DeltaOperation.DELETE,
                    hash: null,
                },
            ],
            deps,
        })

        expect(next.items['accounts/X']).toMatchObject({
            status: BackupItemStatus.IGNORED,
            pendingImport: false,
        })
    })
})

describe('applyDeltas: an account whose record changed but not its secret', () => {
    const RECORD_KEY = 'account-records/X'
    const SECRETS_KEY = 'secrets/X'
    const contents: Record<string, unknown> = {
        [RECORD_KEY]: {
            formatVersion: 2,
            customName: 'Renamed',
            updatedAt: 2,
            chains: [
                { chain: 'algorand', type: 'standaloneKey', address: 'X' },
            ],
        },
        [SECRETS_KEY]: {
            type: 'standaloneKey',
            chain: 'algorand',
            address: 'X',
            privateKey: 'aa',
        },
    }
    const settled = {
        type: BackupItemType.ACCOUNT,
        knownVer: 1,
        baseVer: 1,
        isDirty: false,
        status: BackupItemStatus.ACTIVE,
        lastRemoteHash: 'h1',
        localContentHash: 'c1',
        address: 'X',
    }
    const applyRename = async (
        held: Partial<Record<string, Partial<SyncItemState>>> = {},
        accounts: WalletAccount[] = [],
    ) => {
        const deps = baseDeps()
        deps.listAccounts.mockReturnValue(accounts)
        deps.readItems.mockImplementation(
            async (_backupId: string, _deviceId: string, keys: string[]) =>
                keys.map(key => ({ key, ver: 2, hash: 'h2', payload: key })),
        )
        deps.decrypt.mockImplementation((payload: string) =>
            JSON.stringify(contents[payload]),
        )
        const state = createEmptySyncState('b')
        state.items[RECORD_KEY] = {
            ...settled,
            addresses: ['X'],
            ...held[RECORD_KEY],
        }
        state.items[SECRETS_KEY] = { ...settled, ...held[SECRETS_KEY] }
        state.items['secrets/OTHER'] = { ...settled, address: 'OTHER' }
        await applyDeltas({
            state,
            deltas: [
                {
                    seq: 2,
                    key: RECORD_KEY,
                    type: BackupItemType.ACCOUNT,
                    ver: 2,
                    status: BackupItemStatus.ACTIVE,
                    op: DeltaOperation.UPSERT,
                    hash: 'h2',
                },
            ],
            deps,
        })
        return deps
    }

    beforeEach(() => registerAlgorandAccountsAdapter())

    it('imports the account with the secret the backup holds for it', async () => {
        const deps = await applyRename()

        expect(deps.readItems).toHaveBeenCalledWith('did:pera:ADDR', 'dev', [
            RECORD_KEY,
            SECRETS_KEY,
        ])
        expect(deps.importAccounts).toHaveBeenCalledWith(
            [
                expect.objectContaining({
                    address: 'X',
                    secretsPayload: contents[SECRETS_KEY],
                }),
            ],
            undefined,
            deps.isAborted,
        )
    })

    it.each([
        ['leaves the secret unread', 'local', [RECORD_KEY]],
        ['reads the secret', 'watch', [RECORD_KEY, SECRETS_KEY]],
    ] as const)(
        '%s when a %s account here holds the address',
        async (_name, kind, keys) => {
            const deps = await applyRename({}, [
                {
                    id: 'here',
                    name: '',
                    custody: { kind },
                    chains: { algorand: { address: 'X' } },
                } as WalletAccount,
            ])

            expect(deps.readItems).toHaveBeenCalledWith(
                'did:pera:ADDR',
                'dev',
                keys,
            )
        },
    )

    it('does not bring back an account whose delete is still queued', async () => {
        const deps = await applyRename({
            [RECORD_KEY]: { pendingDelete: true },
            [SECRETS_KEY]: { pendingDelete: true },
        })

        expect(deps.readItems).toHaveBeenCalledWith('did:pera:ADDR', 'dev', [
            RECORD_KEY,
        ])
        expect(deps.importAccounts).not.toHaveBeenCalled()
    })

    it.each([
        ['the account', RECORD_KEY],
        ['its secret', SECRETS_KEY],
    ])('leaves the secret unread while %s is held', async (_name, key) => {
        const deps = await applyRename({ [key]: { pendingImport: true } })

        expect(deps.readItems).toHaveBeenCalledWith('did:pera:ADDR', 'dev', [
            RECORD_KEY,
        ])
    })
})

describe('applyDeltas: contacts', () => {
    const contactDelta = (over: Record<string, unknown> = {}) => ({
        seq: 5,
        key: 'contacts/C1',
        type: BackupItemType.CONTACT,
        ver: 3,
        status: BackupItemStatus.ACTIVE,
        op: DeltaOperation.UPSERT,
        hash: 'rh',
        ...over,
    })

    const trackedContact = (over: Record<string, unknown> = {}) => ({
        type: BackupItemType.CONTACT,
        knownVer: 1,
        baseVer: 1,
        isDirty: false,
        status: BackupItemStatus.ACTIVE,
        lastRemoteHash: 'old',
        localContentHash: null,
        localUpdatedAt: null,
        ...over,
    })

    const serving = (payload: Record<string, unknown>) => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'contacts/C1', ver: 3, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(JSON.stringify(payload))
        return deps
    }

    it('imports a new contact and caches its name', async () => {
        const deps = serving({ address: 'C1', name: 'Alice' })

        const next = await applyDeltas({
            state: createEmptySyncState('b'),
            deltas: [contactDelta()],
            deps,
        })

        expect(deps.importContacts).toHaveBeenCalledWith([
            {
                id: 'algorand:C1',
                addresses: { algorand: 'C1' },
                name: 'Alice',
            },
        ])
        expect(next.items['contacts/C1']).toMatchObject({
            label: 'Alice',
            isDirty: false,
            knownVer: 3,
            baseVer: 3,
        })
    })

    it('holds a contact this device deleted, downloading it only for its name', async () => {
        const deps = serving({ address: 'C1', name: 'Alice' })
        const state = createEmptySyncState('b')
        state.items['contacts/C1'] = trackedContact({
            status: BackupItemStatus.IGNORED,
        })

        const next = await applyDeltas({
            state,
            deltas: [contactDelta({ ver: 4 })],
            deps,
        })

        expect(deps.importContacts).not.toHaveBeenCalled()
        expect(next.items['contacts/C1']).toMatchObject({
            pendingImport: true,
            label: 'Alice',
        })
    })

    it('keeps a strictly newer local rename over the remote copy', async () => {
        const deps = serving({
            address: 'C1',
            name: 'Remote',
            updatedAt: 1000,
        })
        const state = createEmptySyncState('b')
        state.items['contacts/C1'] = trackedContact({
            isDirty: true,
            localUpdatedAt: 2000,
        })

        const next = await applyDeltas({
            state,
            deltas: [contactDelta()],
            deps,
        })

        expect(deps.importContacts).not.toHaveBeenCalled()
        expect(next.items['contacts/C1']).toMatchObject({
            isDirty: true,
            baseVer: 3,
        })
    })

    it('lets the remote win a tie', async () => {
        const deps = serving({
            address: 'C1',
            name: 'Remote',
            updatedAt: 1000,
        })
        const state = createEmptySyncState('b')
        state.items['contacts/C1'] = trackedContact({
            isDirty: true,
            localUpdatedAt: 1000,
        })

        await applyDeltas({ state, deltas: [contactDelta()], deps })

        expect(deps.importContacts).toHaveBeenCalledWith([
            {
                id: 'algorand:C1',
                addresses: { algorand: 'C1' },
                name: 'Remote',
            },
        ])
    })

    describe('records', () => {
        const KEY = 'contact-records/R1'
        const record = (over: Record<string, unknown> = {}) => ({
            formatVersion: 1,
            id: 'id-1',
            name: 'Alice',
            updatedAt: 1000,
            addresses: [
                { family: 'algorand', address: 'C1' },
                { family: 'evm', address: '0xC1' },
            ],
            ...over,
        })
        const servingRecord = (payload: Record<string, unknown>) => {
            const deps = baseDeps()
            deps.readItems.mockResolvedValue([
                { key: KEY, ver: 3, hash: 'rh', payload: 'enc' },
            ])
            deps.decrypt.mockReturnValue(JSON.stringify(payload))
            return deps
        }

        it('imports a record as one contact holding every family', async () => {
            const deps = servingRecord(record())

            const next = await applyDeltas({
                state: createEmptySyncState('b'),
                deltas: [contactDelta({ key: KEY })],
                deps,
            })

            expect(deps.importContacts).toHaveBeenCalledWith([
                {
                    id: 'id-1',
                    name: 'Alice',
                    addresses: { algorand: 'C1', evm: '0xC1' },
                },
            ])
            expect(next.items[KEY]).toMatchObject({
                label: 'Alice',
                address: 'C1',
                addresses: ['C1', '0xC1'],
                isDirty: false,
                knownVer: 3,
                record: { name: 'Alice' },
            })
        })

        it('imports a record and a legacy item of one contact once', async () => {
            const deps = baseDeps()
            deps.readItems.mockResolvedValue([
                { key: 'contacts/C1', ver: 1, hash: 'l', payload: 'legacy' },
                { key: KEY, ver: 3, hash: 'rh', payload: 'record' },
            ])
            deps.decrypt.mockImplementation((payload: string) =>
                JSON.stringify(
                    payload === 'legacy'
                        ? { address: 'C1', name: 'Old name' }
                        : record(),
                ),
            )

            await applyDeltas({
                state: createEmptySyncState('b'),
                deltas: [
                    contactDelta({ key: 'contacts/C1', ver: 1, hash: 'l' }),
                    contactDelta({ key: KEY, seq: 6 }),
                ],
                deps,
            })

            expect(deps.importContacts).toHaveBeenCalledWith([
                {
                    id: 'id-1',
                    name: 'Alice',
                    addresses: { algorand: 'C1', evm: '0xC1' },
                },
            ])
        })

        it('holds a record this device deleted, caching its label', async () => {
            const deps = servingRecord(record())
            const state = createEmptySyncState('b')
            state.items[KEY] = trackedContact({
                status: BackupItemStatus.IGNORED,
            })

            const next = await applyDeltas({
                state,
                deltas: [contactDelta({ key: KEY, ver: 4 })],
                deps,
            })

            expect(deps.importContacts).not.toHaveBeenCalled()
            expect(next.items[KEY]).toMatchObject({
                pendingImport: true,
                label: 'Alice',
                addresses: ['C1', '0xC1'],
            })
        })

        it('tracks a record from a newer format without importing it, dropping a local edit', async () => {
            const deps = servingRecord(record({ formatVersion: 2 }))
            const state = createEmptySyncState('b')
            state.items[KEY] = trackedContact({
                isDirty: true,
                localUpdatedAt: 2000,
            })

            const next = await applyDeltas({
                state,
                deltas: [contactDelta({ key: KEY })],
                deps,
            })

            expect(deps.importContacts).not.toHaveBeenCalled()
            expect(next.items[KEY]).toMatchObject({
                isDirty: false,
                knownVer: 3,
                record: { formatVersion: 2 },
            })
        })

        it('keeps a strictly newer local edit but caches the remote content', async () => {
            const deps = servingRecord(
                record({
                    updatedAt: 1000,
                    addresses: [
                        { family: 'algorand', address: 'C1' },
                        { family: 'solana', address: 'S1' },
                    ],
                }),
            )
            const state = createEmptySyncState('b')
            state.items[KEY] = trackedContact({
                isDirty: true,
                localUpdatedAt: 2000,
            })

            const next = await applyDeltas({
                state,
                deltas: [contactDelta({ key: KEY })],
                deps,
            })

            expect(deps.importContacts).not.toHaveBeenCalled()
            expect(next.items[KEY]).toMatchObject({
                isDirty: true,
                baseVer: 3,
                addresses: ['C1', 'S1'],
            })
        })
    })
})

describe('applyDeltas: passkeys', () => {
    const passkeyDelta = (over: Record<string, unknown> = {}) => ({
        seq: 5,
        key: 'passkeys/P1',
        type: BackupItemType.PASSKEY,
        ver: 3,
        status: BackupItemStatus.ACTIVE,
        op: DeltaOperation.UPSERT,
        hash: 'rh',
        ...over,
    })

    const trackedPasskey = (over: Record<string, unknown> = {}) => ({
        type: BackupItemType.PASSKEY,
        knownVer: 1,
        baseVer: 1,
        isDirty: false,
        status: BackupItemStatus.ACTIVE,
        lastRemoteHash: 'old',
        localContentHash: null,
        localUpdatedAt: null,
        ...over,
    })

    const passkeyPayload = (over: Record<string, unknown> = {}) => ({
        credentialId: 'P1',
        origin: 'webauthn.io',
        identity: 'alice',
        counter: 0,
        publicKeySpkiDer: 'cHVi',
        seedAddress: 'SEEDADDRESS',
        displayName: 'Alice',
        createdAt: 1,
        ...over,
    })

    const serving = (payload: Record<string, unknown>) => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: 'passkeys/P1', ver: 3, hash: 'rh', payload: 'enc' },
        ])
        deps.decrypt.mockReturnValue(JSON.stringify(payload))
        return deps
    }

    it('imports a new credential and caches its display name', async () => {
        const deps = serving(passkeyPayload())

        const next = await applyDeltas({
            state: createEmptySyncState('b'),
            deltas: [passkeyDelta()],
            deps,
        })

        expect(deps.importPasskeys).toHaveBeenCalledWith(
            [{ payload: passkeyPayload(), secret: null }],
            deps.isAborted,
        )
        expect(next.items['passkeys/P1']).toMatchObject({
            label: 'Alice',
            isDirty: false,
            knownVer: 3,
            baseVer: 3,
            address: 'P1',
        })
    })

    describe('with a secret', () => {
        const SECRET_KEY = 'passkey-secrets/P1'
        const secret = { credentialId: 'P1', privateKey: 'a2V5' }

        // Serves whichever keys are asked for, so a test can assert on what
        // the engine chose to read.
        const servingBoth = () => {
            const deps = baseDeps()
            deps.readItems.mockImplementation(
                async (_b: unknown, _d: unknown, keys: string[]) =>
                    keys.map(key => ({
                        key,
                        ver: 3,
                        hash: 'rh',
                        payload: key,
                    })),
            )
            deps.decrypt.mockImplementation((payload: string) =>
                JSON.stringify(
                    payload === SECRET_KEY ? secret : passkeyPayload(),
                ),
            )
            return deps
        }

        it('imports a credential with its secret when both arrive', async () => {
            const deps = servingBoth()

            await applyDeltas({
                state: createEmptySyncState('b'),
                deltas: [passkeyDelta(), passkeyDelta({ key: SECRET_KEY })],
                deps,
            })

            expect(deps.importPasskeys).toHaveBeenCalledWith(
                [{ payload: passkeyPayload(), secret }],
                deps.isAborted,
            )
        })

        const importReporting = async (
            outcome: Partial<PasskeyImportSummary>,
        ) => {
            const deps = servingBoth()
            const next = await applyDeltas({
                state: createEmptySyncState('b'),
                deltas: [passkeyDelta(), passkeyDelta({ key: SECRET_KEY })],
                deps: {
                    ...deps,
                    importPasskeys: vi.fn(async () => ({
                        imported: 0,
                        skipped: [],
                        failed: [],
                        ...outcome,
                    })),
                },
            })
            return [
                next.items['passkeys/P1']?.pendingImport,
                next.items[SECRET_KEY]?.pendingImport,
            ]
        }

        it('offers a credential that could not be written for review', async () => {
            await expect(
                importReporting({
                    failed: [{ credentialId: 'P1', reason: 'native' }],
                }),
            ).resolves.toEqual([true, true])
        })

        it.each([
            ['seed-missing', true],
            ['secret-missing', true],
            ['already-present', false],
            ['pubkey-mismatch', false],
            ['underivable', false],
        ] as const)(
            'offers a credential skipped as %s for review: %s',
            async (reason, isOffered) => {
                await expect(
                    importReporting({
                        skipped: [{ credentialId: 'P1', reason }],
                    }),
                ).resolves.toEqual([isOffered, isOffered])
            },
        )

        describe('when the record is pulled before its secret is uploaded', () => {
            const depsWithoutSeed = () => ({
                ...servingBoth(),
                importPasskeys: vi.fn(
                    async (
                        passkeys: { secret: unknown }[],
                    ): Promise<PasskeyImportSummary> => ({
                        imported: passkeys[0]?.secret ? 1 : 0,
                        skipped: passkeys[0]?.secret
                            ? []
                            : [{ credentialId: 'P1', reason: 'seed-missing' }],
                        failed: [],
                    }),
                ),
            })
            const pullSecret = (state: SyncState, deps: ApplyDeltasDeps) =>
                applyDeltas({
                    state,
                    deltas: [passkeyDelta({ key: SECRET_KEY, seq: 10 })],
                    deps,
                })

            it('offers it, then imports it once the secret arrives', async () => {
                const deps = depsWithoutSeed()

                const held = await applyDeltas({
                    state: createEmptySyncState('b'),
                    deltas: [passkeyDelta()],
                    deps,
                })
                const next = await pullSecret(held, deps)

                expect(held.items['passkeys/P1']?.pendingImport).toBe(true)
                expect(deps.importPasskeys).toHaveBeenLastCalledWith(
                    [{ payload: passkeyPayload(), secret }],
                    deps.isAborted,
                )
                expect(next.items['passkeys/P1']?.pendingImport).toBe(false)
            })

            it('keeps holding one the user has since deleted from the backup', async () => {
                const deps = depsWithoutSeed()
                const held = await applyDeltas({
                    state: createEmptySyncState('b'),
                    deltas: [passkeyDelta()],
                    deps,
                })
                const uploadedAgain = await applyDeltas({
                    state: {
                        ...held,
                        items: {
                            'passkeys/P1': {
                                ...held.items['passkeys/P1']!,
                                status: BackupItemStatus.IGNORED,
                                pendingImport: false,
                            },
                        },
                    },
                    deltas: [passkeyDelta({ ver: 4 })],
                    deps,
                })
                deps.importPasskeys.mockClear()

                const next = await pullSecret(uploadedAgain, deps)

                expect(deps.importPasskeys).not.toHaveBeenCalled()
                expect(next.items['passkeys/P1']?.pendingImport).toBe(true)
            })
        })

        it('reads the unchanged half of a pair alongside the one that changed', async () => {
            const deps = servingBoth()
            const state = createEmptySyncState('b')
            state.items['passkeys/P1'] = trackedPasskey({
                lastRemoteHash: 'rh',
            })

            await applyDeltas({
                state,
                deltas: [passkeyDelta({ key: SECRET_KEY })],
                deps,
            })

            expect(deps.readItems.mock.calls[0]![2]).toEqual([
                SECRET_KEY,
                'passkeys/P1',
            ])
            expect(deps.importPasskeys).toHaveBeenCalledWith(
                [{ payload: passkeyPayload(), secret }],
                deps.isAborted,
            )
        })

        it('never downloads the secret of a credential held for review', async () => {
            const deps = servingBoth()
            const state = createEmptySyncState('b')
            state.items['passkeys/P1'] = trackedPasskey({
                status: BackupItemStatus.IGNORED,
            })
            state.items[SECRET_KEY] = trackedPasskey({
                status: BackupItemStatus.IGNORED,
            })

            await applyDeltas({
                state,
                deltas: [
                    passkeyDelta({ ver: 4 }),
                    passkeyDelta({ key: SECRET_KEY, ver: 4 }),
                ],
                deps,
            })

            expect(deps.readItems.mock.calls[0]![2]).toEqual(['passkeys/P1'])
            expect(deps.importPasskeys).not.toHaveBeenCalled()
        })
    })

    it('holds a credential this device removed, downloading it only for its label', async () => {
        const deps = serving(passkeyPayload())
        const state = createEmptySyncState('b')
        state.items['passkeys/P1'] = trackedPasskey({
            status: BackupItemStatus.IGNORED,
        })

        const next = await applyDeltas({
            state,
            deltas: [passkeyDelta({ ver: 4 })],
            deps,
        })

        expect(deps.importPasskeys).not.toHaveBeenCalled()
        expect(next.items['passkeys/P1']).toMatchObject({
            pendingImport: true,
            label: 'Alice',
        })
    })

    describe('settings', () => {
        const SETTINGS_KEY = 'settings/S'

        const settingsDelta = (over: Record<string, unknown> = {}) => ({
            seq: 9,
            key: SETTINGS_KEY,
            type: BackupItemType.SETTINGS,
            ver: 4,
            status: BackupItemStatus.ACTIVE,
            op: DeltaOperation.UPSERT,
            hash: 'rh',
            ...over,
        })

        const trackedSettings = (now: number, local = TEST_SETTINGS) =>
            reconcileSettings(
                createEmptySyncState('b'),
                SETTINGS_KEY,
                local,
                now,
            )

        const serving = (payload: Record<string, unknown>) => {
            const deps = baseDeps()
            deps.readItems.mockResolvedValue([
                { key: SETTINGS_KEY, ver: 4, hash: 'rh', payload: 'enc' },
            ])
            deps.decrypt.mockReturnValue(JSON.stringify(payload))
            return deps
        }

        it('applies a newer remote setting and adopts the remote version', async () => {
            const deps = serving({
                language: { value: 'de', updatedAt: 50 },
            })

            const next = await applyDeltas({
                state: trackedSettings(1),
                deltas: [settingsDelta()],
                deps,
            })

            expect(deps.importSettings).toHaveBeenCalledWith({
                language: 'de',
            })
            expect(next.items[SETTINGS_KEY]).toMatchObject({
                knownVer: 4,
                baseVer: 4,
                lastRemoteHash: 'rh',
                // The remote lacks the other fields this device holds.
                isDirty: true,
            })
            expect(next.items[SETTINGS_KEY].settingsFields?.language).toEqual({
                value: 'de',
                updatedAt: 50,
                observed: null,
            })
        })

        it('keeps a later local edit and stays dirty to push it', async () => {
            const state = reconcileSettings(
                trackedSettings(1),
                SETTINGS_KEY,
                { ...TEST_SETTINGS, language: 'tr' },
                100,
            )
            const deps = serving({
                currency: {
                    value: { preferred: 'USD', fallback: 'USD' },
                    updatedAt: 0,
                },
                language: { value: 'de', updatedAt: 50 },
                confirmationMode: { value: 'slide', updatedAt: 0 },
                launchAccount: {
                    value: { mode: 'lastUsed', address: null },
                    updatedAt: 0,
                },
            })

            const next = await applyDeltas({
                state,
                deltas: [settingsDelta()],
                deps,
            })

            expect(deps.importSettings).not.toHaveBeenCalled()
            expect(next.items[SETTINGS_KEY]).toMatchObject({
                isDirty: true,
                baseVer: 4,
            })
            expect(
                next.items[SETTINGS_KEY].settingsFields?.language?.value,
            ).toBe('tr')
        })

        it('never holds a returning settings item for review', async () => {
            const deps = serving({ language: { value: 'de', updatedAt: 50 } })
            const state = trackedSettings(1)
            state.items[SETTINGS_KEY] = {
                ...state.items[SETTINGS_KEY],
                status: BackupItemStatus.IGNORED,
            }

            const next = await applyDeltas({
                state,
                deltas: [settingsDelta()],
                deps,
            })

            expect(next.items[SETTINGS_KEY].pendingImport).toBe(false)
            expect(deps.importSettings).toHaveBeenCalledWith({
                language: 'de',
            })
        })

        it('skips a payload that does not parse', async () => {
            const deps = baseDeps()
            deps.readItems.mockResolvedValue([
                { key: SETTINGS_KEY, ver: 4, hash: 'rh', payload: 'enc' },
            ])
            deps.decrypt.mockReturnValue('not json')
            const state = trackedSettings(1)

            const next = await applyDeltas({
                state,
                deltas: [settingsDelta()],
                deps,
            })

            expect(deps.importSettings).not.toHaveBeenCalled()
            expect(next.items[SETTINGS_KEY].settingsFields).toEqual(
                state.items[SETTINGS_KEY].settingsFields,
            )
        })
    })
})
