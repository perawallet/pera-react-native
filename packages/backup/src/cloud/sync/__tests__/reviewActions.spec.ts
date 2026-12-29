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

import {
    accountRecordItemKey,
    passkeyItemKey,
    passkeySecretsItemKey,
} from '../../models/itemKeys'
import {
    registerAlgorandAccountsAdapter,
    registerEthereumAccountsAdapter,
    registerEthereumBackupChain,
} from '../../../__tests__/backupChainFixtures'
import { registerFakeBackupAdapter } from '../../../__tests__/fakeBackupAdapter'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createItemKeyHasher } from '../../crypto/itemKeyHash'
import { backupChainAdapters } from '../../../chain-adapter'
import {
    BackupItemStatus,
    BackupItemType,
    accountItemKey,
    contactItemKey,
    contactRecordItemKey,
    createEmptySyncState,
    secretsItemKey,
    type BackupItemKey,
    type FetchedItem,
    type SyncItemState,
    type SyncState,
} from '../../models'
import {
    deleteContactFromBackup,
    deleteFromBackup,
    deletePasskeyFromBackup,
    forgetReturnedTombstones,
    importContactFromBackup,
    importFromBackup,
    importPasskeyFromBackup,
    holdAccountsInBackup,
    keepAccountInBackup,
    keepContactInBackup,
    keepPasskeyInBackup,
    markAccountForBackup,
    markContactForBackup,
    markPasskeyForBackup,
} from '../reviewActions'
import { BackupSyncAbortedError } from '../types'
import type { LocalItem, PasskeyImportFn, PulledAccount } from '../types'
import { TEST_SETTINGS } from './testSettings'

const hashAddress = createItemKeyHasher(new Uint8Array(32).fill(1))

const accountKey = (address: string): BackupItemKey =>
    accountItemKey(hashAddress(address))
const secretsKey = (address: string): BackupItemKey =>
    secretsItemKey(hashAddress(address))
const contactKey = (address: string): BackupItemKey =>
    contactItemKey(hashAddress(address))
const contactRecordKey = (id: string): BackupItemKey =>
    contactRecordItemKey(hashAddress(id))

const tracked = (
    address: string,
    overrides: Partial<SyncItemState> = {},
): SyncItemState => ({
    type: BackupItemType.ACCOUNT,
    knownVer: 2,
    baseVer: 2,
    isDirty: false,
    status: BackupItemStatus.ACTIVE,
    lastRemoteHash: 'r',
    localContentHash: null,
    localUpdatedAt: null,
    address,
    ...overrides,
})

const baseDeps = () => ({
    backupId: 'did:pera:ADDR',
    deviceId: 'dev',
    encryptionKey: new Uint8Array(32).fill(7),
    hashAddress,
    importAccounts: vi.fn(async (_accounts: PulledAccount[]) => ({
        imported: 1,
        skippedDuplicate: 0,
        failed: [],
    })),
    importContacts: vi.fn(async () => ({ imported: 1, failed: [] })),
    getSettings: () => TEST_SETTINGS,
    importSettings: vi.fn(),
    isAborted: vi.fn(() => false),
    importPasskeys: vi.fn<PasskeyImportFn>(async () => ({
        imported: 1,
        skipped: [],
        failed: [],
    })),
    readItems: vi.fn(async (): Promise<FetchedItem[]> => []),
    deleteItem: vi.fn(async () => ({ seq: 1 })),
    decrypt: vi.fn(),
})

/** Every fixture declares its plaintext per key: the test has to say which
 *  record each opaque key holds. */
const servingPlaintext = (byKey: Record<BackupItemKey, unknown>) =>
    vi.fn((_payload: string, ctx: { key: BackupItemKey }) =>
        JSON.stringify(byKey[ctx.key] ?? {}),
    )

const readsFor = (keys: BackupItemKey[]) =>
    vi.fn(async (_b: unknown, _d: unknown, requested: BackupItemKey[]) =>
        requested
            .filter(key => keys.includes(key))
            .map(key => ({ key, ver: 4, hash: 'rh', payload: 'enc' })),
    )

const withReviewed = (address: string): SyncState => {
    const state = createEmptySyncState('b')
    state.items[accountKey(address)] = tracked(address, {
        pendingImport: true,
    })
    state.items[secretsKey(address)] = tracked(address, {
        pendingImport: true,
    })
    return state
}

const algo25Address = (address: string) => ({ type: 'algo25', address })
const algo25Secrets = (address: string) => ({
    type: 'algo25',
    mnemonic: 'word '.repeat(25).trim(),
    address,
})
const hdWalletAddress = (address: string, seedFirstDerivedAddress: string) => ({
    type: 'hdWallet',
    address,
    seedFirstDerivedAddress,
    publicKey: 'pk',
    account: 0,
    change: 0,
    keyIndex: 0,
    derivationType: 0,
})
const hdSeedSecrets = (address: string) => ({
    type: 'hdSeed',
    seed: 'aa',
    entropy: 'bb',
    address,
})

beforeEach(() => {
    registerFakeBackupAdapter()
})

describe('markAccountForBackup', () => {
    it('forgets a tombstoned secret so reconcile re-tracks it at version 0', () => {
        const state = createEmptySyncState('b')
        state.items[secretsKey('A')] = tracked('A', {
            status: BackupItemStatus.IGNORED,
        })
        state.items[secretsKey('B')] = tracked('B', {
            status: BackupItemStatus.IGNORED,
        })

        const next = markAccountForBackup(state, 'A')

        expect(next.items[secretsKey('A')]).toBeUndefined()
        expect(next.items[secretsKey('B')]).toBeDefined()
    })

    it('drops a legacy tombstone, which would otherwise hold back the record', () => {
        const state = createEmptySyncState('b')
        state.items[accountKey('A')] = tracked('A', {
            status: BackupItemStatus.IGNORED,
        })

        expect(
            markAccountForBackup(state, 'A').items[accountKey('A')],
        ).toBeUndefined()
    })

    it('leaves an item the device has never decrypted alone', () => {
        const state = createEmptySyncState('b')
        state.items[accountKey('A')] = tracked('A', { address: null })

        expect(
            markAccountForBackup(state, 'A').items[accountKey('A')],
        ).toBeDefined()
    })
})

describe('importFromBackup', () => {
    it('reads the address + secrets keys, imports them and clears the review flag', async () => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue([
            { key: accountKey('X'), ver: 4, hash: 'rh', payload: 'enc' },
            { key: secretsKey('X'), ver: 4, hash: 'sh', payload: 'enc' },
        ])
        deps.decrypt.mockImplementation(
            servingPlaintext({
                [accountKey('X')]: algo25Address('X'),
                [secretsKey('X')]: algo25Secrets('X'),
            }),
        )

        const { state, summary } = await importFromBackup({
            state: withReviewed('X'),
            address: 'X',
            deps,
        })

        expect(deps.readItems).toHaveBeenCalledWith('did:pera:ADDR', 'dev', [
            accountKey('X'),
            secretsKey('X'),
        ])
        // `secretsPayload` would be null had the payload failed to parse, which
        // `collect` swallows.
        const [pulled] = deps.importAccounts.mock.calls[0]
        expect(pulled).toEqual([
            {
                address: 'X',
                group: 'X',
                addressPayload: expect.objectContaining({ address: 'X' }),
                secretsPayload: expect.objectContaining({ type: 'algo25' }),
            },
        ])
        expect(summary.imported).toBe(1)
        expect(state.items[accountKey('X')]).toMatchObject({
            pendingImport: false,
            knownVer: 4,
            baseVer: 4,
            lastRemoteHash: 'rh',
        })
    })

    it('also reads the parent seed secret for an HD child', async () => {
        const deps = baseDeps()
        const state = withReviewed('CHILD')
        state.items[secretsKey('SEED')] = tracked('SEED')

        deps.readItems
            .mockResolvedValueOnce([
                {
                    key: accountKey('CHILD'),
                    ver: 4,
                    hash: 'rh',
                    payload: 'enc',
                },
            ])
            .mockResolvedValueOnce([
                { key: secretsKey('SEED'), ver: 2, hash: 'sh', payload: 'enc' },
            ])
        deps.decrypt.mockImplementation(
            servingPlaintext({
                [accountKey('CHILD')]: hdWalletAddress('CHILD', 'SEED'),
                [secretsKey('SEED')]: hdSeedSecrets('SEED'),
            }),
        )

        await importFromBackup({ state, address: 'CHILD', deps })

        expect(deps.readItems).toHaveBeenNthCalledWith(
            2,
            'did:pera:ADDR',
            'dev',
            [secretsKey('SEED')],
        )
        // Two entries: the child, plus the standalone hdSeed the joiner
        // synthesizes so the parent seed is persisted before the child derives.
        // The seed entry only exists if the secrets payload parsed.
        const [pulled] = deps.importAccounts.mock.calls[0]
        expect(pulled.map(account => account.address).sort()).toEqual([
            'CHILD',
            'SEED',
        ])
    })

    it('fails without a read when the backup no longer holds the address', async () => {
        const deps = baseDeps()
        const { summary } = await importFromBackup({
            state: createEmptySyncState('b'),
            address: 'X',
            deps,
        })

        expect(deps.readItems).not.toHaveBeenCalled()
        expect(summary.failed).toHaveLength(1)
    })

    it('keeps the account up for review when its import fails', async () => {
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('X'), secretsKey('X')]),
            decrypt: servingPlaintext({
                [accountKey('X')]: algo25Address('X'),
                [secretsKey('X')]: algo25Secrets('X'),
            }),
            importAccounts: vi.fn(async () => ({
                imported: 0,
                skippedDuplicate: 0,
                failed: [{ address: 'X', reason: 'keystore' }],
            })),
        }
        const state = withReviewed('X')

        const result = await importFromBackup({ state, address: 'X', deps })

        expect(result.state).toBe(state)
        expect(result.summary.failed).toHaveLength(1)
    })

    it('fails and keeps the account up for review when none of its items can be read', async () => {
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('X'), secretsKey('X')]),
            decrypt: vi.fn(() => {
                throw new Error('decrypt')
            }),
        }
        const state = withReviewed('X')

        const result = await importFromBackup({ state, address: 'X', deps })

        expect(deps.importAccounts).not.toHaveBeenCalled()
        expect(result.state).toBe(state)
        expect(result.summary.failed).toHaveLength(1)
    })
})

const backupHolding = (
    addresses: string[],
    secretAddresses: string[],
): SyncState => {
    const state = createEmptySyncState('b')
    for (const address of addresses)
        state.items[accountKey(address)] = tracked(address)
    for (const address of secretAddresses)
        state.items[secretsKey(address)] = tracked(address)
    return state
}

/** Serves `accounts/<hash(A)>` as an HD child of `seedOf[A]`, or as algo25 when
 *  absent. */
const hdAwareDecrypt = (seedOf: Record<string, string>) =>
    servingPlaintext(
        Object.fromEntries(
            Object.entries(seedOf).map(([address, seed]) => [
                accountKey(address),
                hdWalletAddress(address, seed),
            ]),
        ),
    )

describe('deleteFromBackup', () => {
    it('deletes both keys and leaves a tombstone behind', async () => {
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('X')]),
            decrypt: servingPlaintext({
                [accountKey('X')]: algo25Address('X'),
            }),
        }
        const { state: next } = await deleteFromBackup({
            state: withReviewed('X'),
            address: 'X',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(2)
        expect(next.items[accountKey('X')]).toMatchObject({
            status: BackupItemStatus.IGNORED,
            pendingImport: false,
        })
        expect(next.items[secretsKey('X')]).toMatchObject({
            status: BackupItemStatus.IGNORED,
        })
    })

    it('queues a retry instead of throwing when the request fails', async () => {
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('X')]),
            decrypt: servingPlaintext({
                [accountKey('X')]: algo25Address('X'),
            }),
            deleteItem: vi.fn(async () => {
                throw new Error('offline')
            }),
        }

        const { state: next } = await deleteFromBackup({
            state: withReviewed('X'),
            address: 'X',
            deps,
        })

        expect(next.items[accountKey('X')].pendingDelete).toBe(true)
        expect(next.items[accountKey('X')].status).toBe(BackupItemStatus.ACTIVE)
    })

    it('tombstones a key the server no longer holds', async () => {
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('X')]),
            decrypt: servingPlaintext({
                [accountKey('X')]: algo25Address('X'),
            }),
            deleteItem: vi.fn(async () => {
                throw { response: { status: 404 } }
            }),
        }

        const { state: next } = await deleteFromBackup({
            state: withReviewed('X'),
            address: 'X',
            deps,
        })

        expect(next.items[accountKey('X')]).toMatchObject({
            status: BackupItemStatus.IGNORED,
            pendingDelete: false,
        })
    })

    it('keeps the shared seed when a sibling still derives from it', async () => {
        const state = backupHolding(['FIRST', 'CHILD'], ['FIRST'])
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('FIRST'), accountKey('CHILD')]),
            decrypt: hdAwareDecrypt({ FIRST: 'FIRST', CHILD: 'FIRST' }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'FIRST',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        expect(deps.deleteItem).toHaveBeenCalledWith(
            'did:pera:ADDR',
            'dev',
            accountKey('FIRST'),
        )
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.ACTIVE,
        )
    })

    // Whether an item derives from a seed is read off its shape, so a sibling
    // of a kind no registered chain decodes still holds the seed in place.
    it('keeps the shared seed for a sibling whose kind no registered adapter decodes', async () => {
        backupChainAdapters.reset()
        const state = backupHolding(['FIRST', 'CHILD'], ['FIRST'])
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('FIRST'), accountKey('CHILD')]),
            decrypt: servingPlaintext({
                [accountKey('FIRST')]: hdWalletAddress('FIRST', 'FIRST'),
                [accountKey('CHILD')]: {
                    ...hdWalletAddress('CHILD', 'FIRST'),
                    type: 'fixtureHdAccount',
                },
            }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'FIRST',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.ACTIVE,
        )
    })

    it('deletes the seed once no account derives from it any more', async () => {
        const state = backupHolding(['FIRST'], ['FIRST'])
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('FIRST')]),
            decrypt: hdAwareDecrypt({ FIRST: 'FIRST' }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'FIRST',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(2)
        expect(next.items[accountKey('FIRST')].status).toBe(
            BackupItemStatus.IGNORED,
        )
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.IGNORED,
        )
    })

    it('sweeps the seed when the last account of it is a non-first child', async () => {
        const state = backupHolding(['CHILD'], ['FIRST'])
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('CHILD')]),
            decrypt: hdAwareDecrypt({ CHILD: 'FIRST' }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'CHILD',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledWith(
            'did:pera:ADDR',
            'dev',
            secretsKey('FIRST'),
        )
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.IGNORED,
        )
    })

    it('keeps the seed when a sibling cannot be read', async () => {
        const state = backupHolding(['FIRST', 'CHILD'], ['FIRST'])
        const deps = {
            ...baseDeps(),
            readItems: readsFor([accountKey('FIRST')]),
            decrypt: hdAwareDecrypt({ FIRST: 'FIRST' }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'FIRST',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.ACTIVE,
        )
    })

    it('deletes the address alone when the read fails outright', async () => {
        const state = backupHolding(['X'], ['X'])
        const deps = {
            ...baseDeps(),
            readItems: vi.fn(async () => {
                throw new Error('offline')
            }),
        }

        const { state: next } = await deleteFromBackup({
            state,
            address: 'X',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        expect(next.items[secretsKey('X')].status).toBe(BackupItemStatus.ACTIVE)
    })
})

describe('deleteFromBackup for an account that holds no key', () => {
    const WATCH = new Set(['watch'])
    const recordKeyOf = (address: string): BackupItemKey =>
        accountRecordItemKey(hashAddress(address))
    const recordOf = (address: string, type: string, extra = {}) => ({
        formatVersion: 2,
        customName: null,
        chains: [{ chain: 'algorand', type, address, ...extra }],
    })
    const trackedRecord = (
        address: string,
        record: Record<string, unknown>,
    ): SyncItemState => tracked(address, { addresses: [address], record })
    const run = async (state: SyncState, address = 'X') => {
        const deps = baseDeps()
        const result = await deleteFromBackup({
            state,
            address,
            ownKinds: WATCH,
            deps,
        })
        return { deps, ...result }
    }

    it('keeps the record and secret of the account that signs, and offers it for review', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'algo25'),
        )
        state.items[secretsKey('X')] = tracked('X')

        const { deps, keys, state: next } = await run(state)

        expect(deps.deleteItem).not.toHaveBeenCalled()
        expect(keys).toEqual([])
        for (const key of [recordKeyOf('X'), secretsKey('X')]) {
            expect(next.items[key]).toMatchObject({
                status: BackupItemStatus.ACTIVE,
                pendingImport: true,
            })
        }
    })

    it('keeps a secret whose record an older client marked as watched, even with no cached address', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )
        state.items[secretsKey('X')] = tracked('X', { address: null })

        const { deps } = await run(state)

        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    it.each([
        ['a kind that signs', recordOf('X', 'algo25')],
        ['a newer format', { ...recordOf('X', 'watch'), formatVersion: 99 }],
        ['an entry this build cannot read', recordOf('X', 'futureKind')],
    ])('keeps a record of %s', async (_name, record) => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord('X', record)

        const { deps } = await run(state)

        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    it('deletes its own record and keeps the HD account at the same address', async () => {
        const hdKey = accountRecordItemKey(hashAddress('FIRST/0/1'))
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )
        state.items[hdKey] = trackedRecord('X', {
            formatVersion: 2,
            customName: null,
            chains: [{ chain: 'algorand', ...hdWalletAddress('X', 'FIRST') }],
        })
        state.items[secretsKey('FIRST')] = tracked('FIRST')

        const { keys, state: next } = await run(state)

        expect(keys).toEqual([recordKeyOf('X')])
        expect(next.items[recordKeyOf('X')].status).toBe(
            BackupItemStatus.IGNORED,
        )
        expect(next.items[hdKey]).toMatchObject({
            status: BackupItemStatus.ACTIVE,
            pendingImport: true,
        })
        expect(next.items[secretsKey('FIRST')].status).toBe(
            BackupItemStatus.ACTIVE,
        )
    })

    it('keeps the unpushed edit of the account that signs for the address', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'algo25'),
        )
        state.items[recordKeyOf('X')].isDirty = true
        state.items[secretsKey('X')] = tracked('X', { isDirty: true })

        const { state: next } = await run(state)

        expect(next.items[recordKeyOf('X')].isDirty).toBe(true)
        expect(next.items[secretsKey('X')].isDirty).toBe(true)
    })

    it('leaves the HD account and its seed when the watched review row is deleted', async () => {
        const hdKey = accountRecordItemKey(hashAddress('FIRST/0/1'))
        const state = createEmptySyncState('b')
        state.items[hdKey] = trackedRecord('X', {
            formatVersion: 2,
            customName: null,
            chains: [{ chain: 'algorand', ...hdWalletAddress('X', 'FIRST') }],
        })
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )
        state.items[secretsKey('FIRST')] = tracked('FIRST')

        const { keys } = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps: baseDeps(),
        })

        expect(keys).toEqual([recordKeyOf('X')])
    })

    const HARDWARE = {
        deviceId: 'd',
        deviceName: 'Nano',
        accountIndex: 0,
        manufacturer: 'ledger',
        transportType: 'ble',
    }
    const MULTISIG = {
        participantAddresses: ['P', 'Q'],
        threshold: 2,
        version: 1,
    }

    it.each([
        ['hardware', HARDWARE],
        ['multisig', MULTISIG],
    ] as const)(
        'leaves the HD account and its seed when the %s review row is deleted',
        async (kind, fields) => {
            const hdKey = accountRecordItemKey(hashAddress('X/0/1'))
            const state = createEmptySyncState('b')
            state.items[hdKey] = trackedRecord('X', {
                formatVersion: 2,
                customName: null,
                chains: [{ chain: 'algorand', ...hdWalletAddress('X', 'X') }],
            })
            state.items[recordKeyOf('X')] = trackedRecord(
                'X',
                recordOf('X', kind, fields),
            )
            state.items[secretsKey('X')] = tracked('X', {
                accountType: 'hdSeed',
            })
            const deps = baseDeps()

            const { keys } = await deleteFromBackup({
                state,
                address: 'X',
                reviewedKind: kind,
                deps,
            })

            expect(keys).toEqual([recordKeyOf('X')])
            expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        },
    )

    it('leaves a standalone key and its secret when a hardware review row naming its address is deleted', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'algo25'),
        )
        state.items[secretsKey('X')] = tracked('X')
        state.items[recordKeyOf('L')] = tracked('L', {
            addresses: ['L', 'X'],
            record: {
                formatVersion: 2,
                customName: null,
                chains: [
                    {
                        chain: 'algorand',
                        type: 'hardware',
                        address: 'L',
                        ...HARDWARE,
                    },
                    {
                        chain: 'ethereum',
                        type: 'hardware',
                        address: 'X',
                        ...HARDWARE,
                    },
                ],
            },
        })
        const deps = baseDeps()

        const { keys } = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'hardware',
            deps,
        })

        expect(keys).toEqual([recordKeyOf('L')])
        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
    })

    it('deletes the whole copy when a watched review row is all there is', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )

        const result = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps: baseDeps(),
        })

        expect(result?.keys).toEqual([recordKeyOf('X')])
    })

    // An older client's watch account may have replaced the kind on the
    // record of the account that signs for the address.
    it('deletes nothing for a watched review row with a secret under it', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )
        state.items[secretsKey('X')] = tracked('X')
        const deps = baseDeps()

        const result = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps,
        })

        expect(result).toBeNull()
        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    it('deletes nothing for a watched review row with its own secret, even beside another record at the address', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )
        state.items[secretsKey('X')] = tracked('X')
        state.items[recordKeyOf('L')] = tracked('L', {
            addresses: ['L', 'X'],
            record: recordOf('L', 'hardware', HARDWARE),
        })
        const deps = baseDeps()

        const result = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps,
        })

        expect(result).toBeNull()
        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    // pushDirty holds a queued delete to its kinds, so a record another
    // device files there for an account that signs outlives the retry.
    it('limits the retry of a failed delete of a lone watched row to its kind', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )

        const result = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps: {
                ...baseDeps(),
                deleteItem: vi.fn(async () => {
                    throw new Error('offline')
                }),
            },
        })

        expect(result?.state.items[recordKeyOf('X')]).toMatchObject({
            pendingDelete: true,
            pendingDeleteKinds: ['watch'],
        })
    })

    it('deletes nothing for a watched review row whose record holds a key by the time it runs', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'algo25'),
        )
        const deps = baseDeps()

        const result = await deleteFromBackup({
            state,
            address: 'X',
            reviewedKind: 'watch',
            deps,
        })

        expect(result).toBeNull()
        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    describe('when another device filed a signing account since the last sync', () => {
        // This device last saw a watched record; the server now holds a key.
        const staleState = (): SyncState => {
            const state = createEmptySyncState('b')
            state.items[recordKeyOf('X')] = trackedRecord(
                'X',
                recordOf('X', 'watch'),
            )
            return state
        }
        const serverDeps = (held: Record<BackupItemKey, unknown>) => ({
            ...baseDeps(),
            readItems: readsFor(Object.keys(held)),
            decrypt: servingPlaintext(held),
        })
        const signing = {
            [recordKeyOf('X')]: recordOf('X', 'algo25'),
            [secretsKey('X')]: algo25Secrets('X'),
        }

        it('keeps its record and secret when the watched account is removed', async () => {
            const deps = serverDeps(signing)

            const result = await deleteFromBackup({
                state: staleState(),
                address: 'X',
                ownKinds: WATCH,
                deps,
            })

            expect(deps.deleteItem).not.toHaveBeenCalled()
            expect(result?.keys).toEqual([])
            for (const key of [recordKeyOf('X'), secretsKey('X')]) {
                expect(result?.state.items[key]).toMatchObject({
                    status: BackupItemStatus.ACTIVE,
                    pendingImport: true,
                })
            }
        })

        it('keeps a secret filed under a record that still reads as watched', async () => {
            const deps = serverDeps({
                ...signing,
                [recordKeyOf('X')]: recordOf('X', 'watch'),
            })

            await deleteFromBackup({
                state: staleState(),
                address: 'X',
                ownKinds: WATCH,
                deps,
            })

            expect(deps.deleteItem).not.toHaveBeenCalled()
        })

        it('refuses the delete of a watched review row', async () => {
            const deps = serverDeps(signing)

            const result = await deleteFromBackup({
                state: staleState(),
                address: 'X',
                reviewedKind: 'watch',
                deps,
            })

            expect(result).toBeNull()
            expect(deps.deleteItem).not.toHaveBeenCalled()
        })

        it('queues the delete, without sending it, when the server cannot be read', async () => {
            const deps = {
                ...baseDeps(),
                readItems: vi.fn(async () => {
                    throw new Error('offline')
                }),
            }

            const result = await deleteFromBackup({
                state: staleState(),
                address: 'X',
                ownKinds: WATCH,
                deps,
            })

            expect(deps.deleteItem).not.toHaveBeenCalled()
            expect(result?.state.items[recordKeyOf('X')]).toMatchObject({
                status: BackupItemStatus.ACTIVE,
                pendingDelete: true,
                pendingDeleteKinds: ['watch'],
            })
        })

        it('still deletes a record the server also holds as watched', async () => {
            const deps = serverDeps({
                [recordKeyOf('X')]: recordOf('X', 'watch'),
            })

            const result = await deleteFromBackup({
                state: staleState(),
                address: 'X',
                ownKinds: WATCH,
                deps,
            })

            expect(result?.keys).toEqual([recordKeyOf('X')])
            expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        })
    })

    it('limits a later retry to the kinds it may delete', async () => {
        const state = createEmptySyncState('b')
        state.items[recordKeyOf('X')] = trackedRecord(
            'X',
            recordOf('X', 'watch'),
        )

        const { state: next } = await deleteFromBackup({
            state,
            address: 'X',
            ownKinds: WATCH,
            deps: {
                ...baseDeps(),
                deleteItem: vi.fn(async () => {
                    throw new Error('offline')
                }),
            },
        })

        expect(next.items[recordKeyOf('X')]).toMatchObject({
            pendingDelete: true,
            pendingDeleteKinds: ['watch'],
        })
    })
})

describe('keepAccountInBackup', () => {
    it('marks the live keys for review so the copy survives on the server', () => {
        const state = createEmptySyncState('b')
        state.items[accountKey('X')] = tracked('X', { isDirty: true })
        state.items[secretsKey('X')] = tracked('X')

        const next = keepAccountInBackup(state, 'X')

        expect(next.items[accountKey('X')]).toMatchObject({
            pendingImport: true,
            isDirty: false,
            status: BackupItemStatus.ACTIVE,
        })
        expect(next.items[secretsKey('X')].pendingImport).toBe(true)
    })

    it('leaves a tombstoned key alone', () => {
        const state = createEmptySyncState('b')
        state.items[accountKey('X')] = tracked('X', {
            status: BackupItemStatus.IGNORED,
        })

        const next = keepAccountInBackup(state, 'X')

        expect(next.items[accountKey('X')].pendingImport).toBeUndefined()
    })
})

describe('contact review actions', () => {
    const contact = (overrides: Partial<SyncItemState> = {}): SyncState => {
        const state = createEmptySyncState('b')
        state.items[contactKey('A')] = tracked('A', {
            type: BackupItemType.CONTACT,
            ...overrides,
        })
        return state
    }

    const servingContact = (payload: Record<string, unknown> | null) => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue(
            payload === null
                ? []
                : [
                      {
                          key: contactKey('A'),
                          ver: 4,
                          hash: 'rh',
                          payload: 'enc',
                      },
                  ],
        )
        deps.decrypt.mockReturnValue(JSON.stringify(payload ?? {}))
        return deps
    }

    it('markContactForBackup clears the hold on a legacy item the backup still has', () => {
        const next = markContactForBackup(
            contact({ pendingImport: true, pendingDelete: true }),
            'algorand:A',
        )

        expect(next.items[contactKey('A')]).toMatchObject({
            pendingImport: false,
            pendingDelete: false,
        })
    })

    it('markContactForBackup drops a deleted legacy item, which would otherwise hold back the record', () => {
        const state = contact({ status: BackupItemStatus.IGNORED })

        expect(
            markContactForBackup(state, 'algorand:A').items[contactKey('A')],
        ).toBeUndefined()
    })

    it('keepContactInBackup holds it for review with its name', () => {
        const next = keepContactInBackup(
            contact({ isDirty: true }),
            'algorand:A',
            'Alice',
        )

        expect(next.items[contactKey('A')]).toMatchObject({
            pendingImport: true,
            isDirty: false,
            pendingDelete: false,
            label: 'Alice',
        })
    })

    it('keepContactInBackup leaves a contact the backup never held alone', () => {
        const state = contact({ status: BackupItemStatus.IGNORED })

        expect(keepContactInBackup(state, 'algorand:A', 'Alice')).toEqual(state)
    })

    it('importContactFromBackup re-reads the item and imports it', async () => {
        const deps = servingContact({ address: 'A', name: 'Alice' })

        const { state: next, summary } = await importContactFromBackup({
            state: contact({ pendingImport: true }),
            id: 'algorand:A',
            deps,
        })

        expect(deps.importContacts).toHaveBeenCalledWith([
            {
                id: 'algorand:A',
                addresses: { algorand: 'A' },
                name: 'Alice',
            },
        ])
        expect(summary.imported).toBe(1)
        expect(next.items[contactKey('A')]).toMatchObject({
            pendingImport: false,
            label: 'Alice',
            knownVer: 4,
        })
    })

    it('importContactFromBackup keeps the contact up for review when its import fails', async () => {
        const deps = {
            ...servingContact({ address: 'A', name: 'Alice' }),
            importContacts: vi.fn(async () => ({
                imported: 0,
                failed: [{ id: 'algorand:A', reason: 'taken' }],
            })),
        }
        const state = contact({ pendingImport: true })

        const result = await importContactFromBackup({
            state,
            id: 'algorand:A',
            deps,
        })

        expect(result.state).toBe(state)
        expect(result.summary.failed).toHaveLength(1)
    })

    it('importContactFromBackup reports a contact the backup no longer holds', async () => {
        const deps = servingContact(null)

        const { summary } = await importContactFromBackup({
            state: contact({ status: BackupItemStatus.IGNORED }),
            id: 'algorand:A',
            deps,
        })

        expect(deps.readItems).not.toHaveBeenCalled()
        expect(summary.imported).toBe(0)
        expect(summary.failed).toHaveLength(1)
    })

    it('deleteContactFromBackup deletes the one key and tombstones it', async () => {
        const deps = baseDeps()

        const { state: next } = await deleteContactFromBackup({
            state: contact(),
            id: 'algorand:A',
            deps,
        })

        expect(deps.deleteItem).toHaveBeenCalledTimes(1)
        expect(deps.deleteItem).toHaveBeenCalledWith(
            'did:pera:ADDR',
            'dev',
            contactKey('A'),
        )
        expect(next.items[contactKey('A')]).toMatchObject({
            status: BackupItemStatus.IGNORED,
            pendingDelete: false,
        })
    })

    it('deleteContactFromBackup makes no request for a contact already gone', async () => {
        const deps = baseDeps()

        await deleteContactFromBackup({
            state: contact({ status: BackupItemStatus.IGNORED }),
            id: 'algorand:A',
            deps,
        })

        expect(deps.deleteItem).not.toHaveBeenCalled()
    })
})

describe('contact review actions on a record', () => {
    const REC = contactRecordKey('id-1')
    const record = {
        formatVersion: 1,
        id: 'id-1',
        name: 'Alice',
        addresses: [
            { family: 'algorand', address: 'A' },
            { family: 'evm', address: '0xB' },
        ],
    }
    const held = (overrides: Partial<SyncItemState> = {}): SyncState => {
        const state = createEmptySyncState('b')
        state.items[REC] = tracked('A', {
            type: BackupItemType.CONTACT,
            addresses: ['A', '0xB'],
            record,
            ...overrides,
        })
        return state
    }
    const withLegacy = (
        state: SyncState,
        over: Partial<SyncItemState> = {},
    ) => {
        state.items[contactKey('A')] = tracked('A', {
            type: BackupItemType.CONTACT,
            ...over,
        })
        state.items[contactKey('0xB')] = tracked('0xB', {
            type: BackupItemType.CONTACT,
            ...over,
        })
        return state
    }

    it('mark clears the hold on a live record', () => {
        const next = markContactForBackup(
            held({ pendingImport: true, pendingDelete: true }),
            'id-1',
        )

        expect(next.items[REC]).toMatchObject({
            pendingImport: false,
            pendingDelete: false,
        })
    })

    it('mark drops a dead record so it re-uploads as new, and its dead legacy items', () => {
        const state = withLegacy(held({ status: BackupItemStatus.IGNORED }), {
            status: BackupItemStatus.IGNORED,
        })

        const next = markContactForBackup(state, 'id-1')

        expect(next.items[REC]).toBeUndefined()
        expect(next.items[contactKey('A')]).toBeUndefined()
        expect(next.items[contactKey('0xB')]).toBeUndefined()
    })

    it('keep holds the record and every live legacy item, naming each', () => {
        const state = withLegacy(held({ isDirty: true }))

        const next = keepContactInBackup(state, 'id-1', 'Alice')

        for (const key of [REC, contactKey('A'), contactKey('0xB')]) {
            expect(next.items[key]).toMatchObject({
                pendingImport: true,
                isDirty: false,
                label: 'Alice',
            })
        }
    })

    it('delete removes the record and the legacy items of its addresses', async () => {
        const deps = baseDeps()

        const { state: next, keys } = await deleteContactFromBackup({
            state: withLegacy(held()),
            id: 'id-1',
            deps,
        })

        expect(keys.sort()).toEqual(
            [REC, contactKey('A'), contactKey('0xB')].sort(),
        )
        expect(deps.deleteItem).toHaveBeenCalledTimes(3)
        expect(next.items[REC]).toMatchObject({
            status: BackupItemStatus.IGNORED,
        })
    })

    it("delete leaves another contact's record that shares an address alone", async () => {
        const deps = baseDeps()
        const state = held()
        state.items[contactRecordKey('id-2')] = tracked('A', {
            type: BackupItemType.CONTACT,
            addresses: ['A'],
            record: { ...record, id: 'id-2' },
        })

        const { keys } = await deleteContactFromBackup({
            state,
            id: 'id-1',
            deps,
        })

        expect(keys).toEqual([REC])
    })

    it('import reads only the record when one is live, and clears every live key', async () => {
        const deps = baseDeps()
        deps.readItems = readsFor([REC, contactKey('A')])
        deps.decrypt = servingPlaintext({
            [REC]: record,
            [contactKey('A')]: { address: 'A', name: 'Stale' },
        })

        const { state: next, summary } = await importContactFromBackup({
            state: withLegacy(held({ pendingImport: true }), {
                pendingImport: true,
            }),
            id: 'id-1',
            deps,
        })

        expect(deps.readItems).toHaveBeenCalledWith('did:pera:ADDR', 'dev', [
            REC,
        ])
        expect(deps.importContacts).toHaveBeenCalledWith([
            {
                id: 'id-1',
                name: 'Alice',
                addresses: { algorand: 'A', evm: '0xB' },
            },
        ])
        expect(summary.imported).toBe(1)
        for (const key of [REC, contactKey('A')]) {
            expect(next.items[key]).toMatchObject({
                pendingImport: false,
                label: 'Alice',
            })
        }
    })

    it('import refuses a record from a newer format and leaves the state as it was', async () => {
        const deps = baseDeps()
        deps.readItems = readsFor([REC])
        deps.decrypt = servingPlaintext({
            [REC]: { ...record, formatVersion: 2 },
        })
        const state = held({ pendingImport: true })

        const { state: next, summary } = await importContactFromBackup({
            state,
            id: 'id-1',
            deps,
        })

        expect(deps.importContacts).not.toHaveBeenCalled()
        expect(summary.failed).toEqual([
            { id: 'id-1', reason: 'Needs a newer version of Pera' },
        ])
        expect(next).toBe(state)
    })

    it('import refuses a record holding no family this build reads', async () => {
        const deps = baseDeps()
        deps.readItems = readsFor([REC])
        deps.decrypt = servingPlaintext({
            [REC]: {
                ...record,
                addresses: [{ family: 'solana', address: 'S' }],
            },
        })

        const { summary } = await importContactFromBackup({
            state: held({ pendingImport: true }),
            id: 'id-1',
            deps,
        })

        expect(deps.importContacts).not.toHaveBeenCalled()
        expect(summary.imported).toBe(0)
    })
})

const PASSKEY_ONE_KEY = passkeyItemKey(hashAddress('one'))
const PASSKEY_ONE_SECRET_KEY = passkeySecretsItemKey(hashAddress('one'))

describe('passkey review actions', () => {
    const passkey = (overrides: Partial<SyncItemState> = {}): SyncState => {
        const state = createEmptySyncState('b')
        state.items[PASSKEY_ONE_KEY] = tracked('one', {
            type: BackupItemType.PASSKEY,
            ...overrides,
        })
        return state
    }

    const servingPasskey = (payload: Record<string, unknown> | null) => {
        const deps = baseDeps()
        deps.readItems.mockResolvedValue(
            payload === null
                ? []
                : [
                      {
                          key: PASSKEY_ONE_KEY,
                          ver: 4,
                          hash: 'rh',
                          payload: 'enc',
                      },
                  ],
        )
        deps.decrypt.mockReturnValue(JSON.stringify(payload ?? {}))
        return deps
    }

    it('markPasskeyForBackup drops the tombstone so the item re-uploads at version 0', () => {
        const next = markPasskeyForBackup(
            passkey({ status: BackupItemStatus.IGNORED }),
            'one',
        )

        expect(next.items[PASSKEY_ONE_KEY]).toBeUndefined()
    })

    it('keepPasskeyInBackup holds the item for review with its label', () => {
        const next = keepPasskeyInBackup(passkey(), 'one', 'Alice')

        expect(next.items[PASSKEY_ONE_KEY]).toMatchObject({
            pendingImport: true,
            label: 'Alice',
        })
    })

    it('keepPasskeyInBackup holds the item even if its secret is uploaded later', () => {
        const next = keepPasskeyInBackup(
            passkey({ isAwaitingSecret: true }),
            'one',
            'Alice',
        )

        expect(next.items[PASSKEY_ONE_KEY]).toMatchObject({
            pendingImport: true,
            isAwaitingSecret: false,
        })
    })

    it('keepPasskeyInBackup leaves a state the backup does not hold alone', () => {
        const state = passkey({ status: BackupItemStatus.IGNORED })

        expect(keepPasskeyInBackup(state, 'one', 'Alice')).toBe(state)
    })

    it('deletePasskeyFromBackup tombstones the key it deleted', async () => {
        const deps = baseDeps()

        const result = await deletePasskeyFromBackup({
            state: passkey(),
            credentialId: 'one',
            deps,
        })

        expect(result.keys).toEqual([PASSKEY_ONE_KEY])
        expect(result.state.items[PASSKEY_ONE_KEY].status).toBe(
            BackupItemStatus.IGNORED,
        )
    })

    it('deletePasskeyFromBackup makes no request for a credential already gone', async () => {
        const deps = baseDeps()

        await deletePasskeyFromBackup({
            state: passkey({ status: BackupItemStatus.IGNORED }),
            credentialId: 'one',
            deps,
        })

        expect(deps.deleteItem).not.toHaveBeenCalled()
    })

    it('importPasskeyFromBackup reports a credential the backup does not hold', async () => {
        const deps = servingPasskey(null)

        const { summary } = await importPasskeyFromBackup({
            state: passkey({ status: BackupItemStatus.IGNORED }),
            credentialId: 'one',
            deps,
        })

        expect(deps.readItems).not.toHaveBeenCalled()
        expect(summary.imported).toBe(0)
        expect(summary.failed[0].credentialId).toBe('one')
    })

    it('importPasskeyFromBackup keeps the credential up for review when its import fails', async () => {
        const deps = servingPasskey({
            credentialId: 'one',
            origin: 'https://example.com',
            publicKeySpkiDer: 'pk',
            createdAt: 5,
            updatedAt: 5,
        })
        deps.importPasskeys.mockResolvedValueOnce({
            imported: 0,
            skipped: [],
            failed: [{ credentialId: 'one', reason: 'native' }],
        })
        const state = passkey({ pendingImport: true })

        const result = await importPasskeyFromBackup({
            state,
            credentialId: 'one',
            deps,
        })

        expect(result.state).toBe(state)
        expect(result.summary.failed).toHaveLength(1)
    })

    it('importPasskeyFromBackup imports nothing once the sync is stopped', async () => {
        const deps = servingPasskey({
            credentialId: 'one',
            origin: 'https://example.com',
            identity: 'user@example.com',
            counter: 0,
            publicKeySpkiDer: 'pk',
            seedAddress: 'SEED',
            displayName: 'Alice',
            createdAt: 5,
            updatedAt: 5,
        })
        deps.isAborted.mockReturnValue(true)

        await expect(
            importPasskeyFromBackup({
                state: passkey({ pendingImport: true }),
                credentialId: 'one',
                deps,
            }),
        ).rejects.toThrow(BackupSyncAbortedError)

        expect(deps.importPasskeys).not.toHaveBeenCalled()
    })

    it('importPasskeyFromBackup re-reads the item and imports it', async () => {
        const deps = servingPasskey({
            credentialId: 'one',
            origin: 'https://example.com',
            identity: 'user@example.com',
            counter: 0,
            publicKeySpkiDer: 'pk',
            seedAddress: 'SEED',
            displayName: 'Alice',
            createdAt: 5,
            updatedAt: 5,
        })

        const { state: next, summary } = await importPasskeyFromBackup({
            state: passkey({ pendingImport: true }),
            credentialId: 'one',
            deps,
        })

        expect(deps.importPasskeys).toHaveBeenCalledWith(
            [
                {
                    payload: expect.objectContaining({ credentialId: 'one' }),
                    secret: null,
                },
            ],
            deps.isAborted,
        )
        expect(summary.imported).toBe(1)
        expect(next.items[PASSKEY_ONE_KEY]).toMatchObject({
            pendingImport: false,
            label: 'Alice',
            knownVer: 4,
        })
    })

    it.each(['seed-missing', 'secret-missing'] as const)(
        'importPasskeyFromBackup keeps the row and fails when the import skips it as %s',
        async reason => {
            const deps = servingPasskey({
                credentialId: 'one',
                origin: 'https://example.com',
                publicKeySpkiDer: 'pk',
                createdAt: 5,
                updatedAt: 5,
            })
            deps.importPasskeys.mockResolvedValueOnce({
                imported: 0,
                skipped: [{ credentialId: 'one', reason }],
                failed: [],
            })
            const state = passkey({ pendingImport: true })

            const { state: next, summary } = await importPasskeyFromBackup({
                state,
                credentialId: 'one',
                deps,
            })

            expect(next).toBe(state)
            expect(summary.failed).toEqual([{ credentialId: 'one', reason }])
        },
    )

    it.each([
        { reason: 'pubkey-mismatch', failures: 1 },
        { reason: 'underivable', failures: 1 },
        { reason: 'already-present', failures: 0 },
    ] as const)(
        'importPasskeyFromBackup drops the row and reports $failures failures when the import skips it as $reason',
        async ({ reason, failures }) => {
            const deps = servingPasskey({
                credentialId: 'one',
                origin: 'https://example.com',
                publicKeySpkiDer: 'pk',
                createdAt: 5,
                updatedAt: 5,
            })
            deps.importPasskeys.mockResolvedValueOnce({
                imported: 0,
                skipped: [{ credentialId: 'one', reason }],
                failed: [],
            })

            const { state: next, summary } = await importPasskeyFromBackup({
                state: passkey({ pendingImport: true }),
                credentialId: 'one',
                deps,
            })

            expect(next.items[PASSKEY_ONE_KEY]?.pendingImport).toBe(false)
            expect(summary.failed).toHaveLength(failures)
        },
    )

    describe('with a backed-up secret', () => {
        const pair = (overrides: Partial<SyncItemState> = {}): SyncState => {
            const state = passkey(overrides)
            state.items[PASSKEY_ONE_SECRET_KEY] = tracked('one', {
                type: BackupItemType.PASSKEY,
                ...overrides,
            })
            return state
        }

        const record = {
            credentialId: 'one',
            origin: 'https://example.com',
            publicKeySpkiDer: 'pk',
            createdAt: 5,
            updatedAt: 5,
        }
        const secret = { credentialId: 'one', privateKey: 'a2V5' }

        it('markPasskeyForBackup drops both tombstones', () => {
            const next = markPasskeyForBackup(
                pair({ status: BackupItemStatus.IGNORED }),
                'one',
            )

            expect(next.items[PASSKEY_ONE_KEY]).toBeUndefined()
            expect(next.items[PASSKEY_ONE_SECRET_KEY]).toBeUndefined()
        })

        it('markPasskeyForBackup keeps the version of items the server still holds', () => {
            const next = markPasskeyForBackup(
                pair({ pendingDelete: true, knownVer: 2, baseVer: 2 }),
                'one',
            )

            for (const key of [PASSKEY_ONE_KEY, PASSKEY_ONE_SECRET_KEY]) {
                expect(next.items[key]).toMatchObject({
                    pendingDelete: false,
                    pendingImport: false,
                    baseVer: 2,
                })
            }
        })

        it('keepPasskeyInBackup holds both items, labelling the record', () => {
            const next = keepPasskeyInBackup(pair(), 'one', 'Alice')

            expect(next.items[PASSKEY_ONE_KEY]).toMatchObject({
                pendingImport: true,
                label: 'Alice',
            })
            expect(next.items[PASSKEY_ONE_SECRET_KEY]).toMatchObject({
                pendingImport: true,
            })
        })

        it('deletePasskeyFromBackup deletes the secret with the record', async () => {
            const deps = baseDeps()

            const result = await deletePasskeyFromBackup({
                state: pair(),
                credentialId: 'one',
                deps,
            })

            expect(result.keys).toEqual([
                PASSKEY_ONE_KEY,
                PASSKEY_ONE_SECRET_KEY,
            ])
            expect(deps.deleteItem).toHaveBeenCalledTimes(2)
            expect(result.state.items[PASSKEY_ONE_SECRET_KEY]!.status).toBe(
                BackupItemStatus.IGNORED,
            )
        })

        it('importPasskeyFromBackup reads and imports both halves', async () => {
            const deps = baseDeps()
            deps.readItems.mockImplementation(
                async (_b: unknown, _d: unknown, keys: string[]) =>
                    keys.map(key => ({
                        key,
                        ver: 4,
                        hash: 'rh',
                        payload: key,
                    })),
            )
            deps.decrypt.mockImplementation((payload: string) =>
                JSON.stringify(
                    payload === PASSKEY_ONE_SECRET_KEY ? secret : record,
                ),
            )

            const { state: next } = await importPasskeyFromBackup({
                state: pair({ pendingImport: true }),
                credentialId: 'one',
                deps,
            })

            expect(deps.importPasskeys).toHaveBeenCalledWith(
                [{ payload: record, secret }],
                deps.isAborted,
            )
            expect(next.items[PASSKEY_ONE_SECRET_KEY]).toMatchObject({
                pendingImport: false,
                knownVer: 4,
            })
        })

        const pairWithAddresslessSecret = (
            overrides: Partial<SyncItemState> = {},
        ): SyncState => {
            const state = pair(overrides)
            const { address: _address, ...secret } = state.items[
                PASSKEY_ONE_SECRET_KEY
            ] as SyncItemState
            state.items[PASSKEY_ONE_SECRET_KEY] = secret as SyncItemState
            return state
        }

        it('deletePasskeyFromBackup deletes a secret it never downloaded', async () => {
            const deps = baseDeps()

            const result = await deletePasskeyFromBackup({
                state: pairWithAddresslessSecret(),
                credentialId: 'one',
                deps,
            })

            expect(result.keys).toEqual([
                PASSKEY_ONE_KEY,
                PASSKEY_ONE_SECRET_KEY,
            ])
        })

        it('importPasskeyFromBackup reads a secret it never downloaded', async () => {
            const deps = baseDeps()
            deps.readItems.mockImplementation(
                async (_b: unknown, _d: unknown, keys: string[]) =>
                    keys.map(key => ({
                        key,
                        ver: 4,
                        hash: 'rh',
                        payload: key,
                    })),
            )
            deps.decrypt.mockImplementation((payload: string) =>
                JSON.stringify(
                    payload === PASSKEY_ONE_SECRET_KEY ? secret : record,
                ),
            )

            await importPasskeyFromBackup({
                state: pairWithAddresslessSecret({ pendingImport: true }),
                credentialId: 'one',
                deps,
            })

            expect(deps.importPasskeys).toHaveBeenCalledWith(
                [{ payload: record, secret }],
                deps.isAborted,
            )
        })

        it('keepPasskeyInBackup holds a secret it never downloaded', () => {
            const next = keepPasskeyInBackup(
                pairWithAddresslessSecret(),
                'one',
                'Alice',
            )

            expect(next.items[PASSKEY_ONE_SECRET_KEY]).toMatchObject({
                pendingImport: true,
            })
        })

        it('importPasskeyFromBackup still imports when the secret is unreadable', async () => {
            const deps = baseDeps()
            deps.readItems.mockImplementation(
                async (_b: unknown, _d: unknown, keys: string[]) =>
                    keys.map(key => ({
                        key,
                        ver: 4,
                        hash: 'rh',
                        payload: key,
                    })),
            )
            deps.decrypt.mockImplementation((payload: string) =>
                payload === PASSKEY_ONE_SECRET_KEY
                    ? '{"nope":true}'
                    : JSON.stringify(record),
            )

            await importPasskeyFromBackup({
                state: pair({ pendingImport: true }),
                credentialId: 'one',
                deps,
            })

            expect(deps.importPasskeys).toHaveBeenCalledWith(
                [{ payload: record, secret: null }],
                deps.isAborted,
            )
        })
    })

    it('importPasskeyFromBackup falls back to the origin when no display name was cached', async () => {
        const deps = servingPasskey({
            credentialId: 'one',
            origin: 'https://example.com',
            identity: 'user@example.com',
            counter: 0,
            publicKeySpkiDer: 'pk',
            seedAddress: 'SEED',
            createdAt: 5,
            updatedAt: 5,
        })

        const { state: next } = await importPasskeyFromBackup({
            state: passkey({ pendingImport: true }),
            credentialId: 'one',
            deps,
        })

        expect(next.items[PASSKEY_ONE_KEY]).toMatchObject({
            label: 'https://example.com',
        })
    })
})

describe('an account record on two chains', () => {
    const SEED = 'SEED'
    const recordKey = (keyIndex: number) =>
        accountRecordItemKey(hashAddress(`${SEED}/0/${keyIndex}`))
    const hdRecord = (
        algorand: string,
        ethereum: string,
        keyIndex: number,
    ) => ({
        formatVersion: 2,
        customName: null,
        updatedAt: 1,
        chains: [
            {
                chain: 'algorand',
                type: 'hdWallet',
                address: algorand,
                seedFirstDerivedAddress: SEED,
                publicKey: 'aa',
                account: 0,
                change: 0,
                keyIndex,
                derivationType: 9,
            },
            {
                chain: 'ethereum',
                type: 'hdChain',
                address: ethereum,
                seedFirstDerivedAddress: SEED,
                account: 0,
                keyIndex,
            },
        ],
    })
    const withRecord = (
        state: SyncState,
        [algorand, ethereum, keyIndex]: [string, string, number],
        overrides: Partial<SyncItemState> = {},
    ): SyncState => {
        state.items[recordKey(keyIndex)] = tracked(algorand, {
            addresses: [algorand, ethereum],
            accountType: 'hdWallet',
            record: hdRecord(algorand, ethereum, keyIndex),
            ...overrides,
        })
        return state
    }
    const CHILD: [string, string, number] = ['CHILD', '0xeth', 0]
    const OTHER: [string, string, number] = ['OTHER', '0xother', 1]
    const withSeed = (
        state: SyncState,
        overrides: Partial<SyncItemState> = {},
    ) => {
        state.items[secretsKey(SEED)] = tracked(SEED, {
            accountType: 'hdSeed',
            ...overrides,
        })
        return state
    }
    const servingRecords = () => ({
        ...baseDeps(),
        readItems: readsFor([recordKey(0), recordKey(1), secretsKey(SEED)]),
        decrypt: servingPlaintext({
            [recordKey(0)]: hdRecord(...CHILD),
            [recordKey(1)]: hdRecord(...OTHER),
            [secretsKey(SEED)]: hdSeedSecrets(SEED),
        }),
    })

    const watchKey = accountRecordItemKey(hashAddress('CHILD'))
    const watchRecord = {
        formatVersion: 2,
        customName: null,
        updatedAt: 1,
        chains: [{ chain: 'algorand', type: 'watch', address: 'CHILD' }],
    }
    /** The watched record first, as the backup lists it when it was there
     *  before the account that signs. */
    const withWatchRecordFirst = (
        overrides: Partial<SyncItemState> = {},
    ): SyncState => {
        const state = createEmptySyncState('b')
        state.items[watchKey] = tracked('CHILD', {
            addresses: ['CHILD'],
            accountType: 'watch',
            record: watchRecord,
            ...overrides,
        })
        return withSeed(withRecord(state, CHILD, overrides), overrides)
    }

    describe('holdAccountsInBackup', () => {
        it('holds a left-out account whose address stays watched', () => {
            const state = withWatchRecordFirst()

            const next = holdAccountsInBackup(
                state,
                ['CHILD', '0xeth'],
                [],
                ['CHILD'],
            )

            expect(next.items[recordKey(0)].pendingImport).toBe(true)
            expect(next.items[secretsKey(SEED)].pendingImport).toBe(true)
            expect(next.items[watchKey].pendingImport).toBeUndefined()
        })

        it('holds a left-out account and the seed no restored account derives from', () => {
            const state = withSeed(withRecord(createEmptySyncState('b'), CHILD))

            const next = holdAccountsInBackup(state, ['CHILD'], [])

            expect(next.items[recordKey(0)]).toMatchObject({
                pendingImport: true,
                isDirty: false,
                status: BackupItemStatus.ACTIVE,
            })
            expect(next.items[secretsKey(SEED)].pendingImport).toBe(true)
        })

        it('keeps the seed live while a restored account derives from it', () => {
            const state = withSeed(
                withRecord(withRecord(createEmptySyncState('b'), CHILD), OTHER),
            )

            const next = holdAccountsInBackup(state, ['CHILD'], ['OTHER'])

            expect(next.items[recordKey(0)].pendingImport).toBe(true)
            expect(next.items[recordKey(1)].pendingImport).toBeUndefined()
            expect(next.items[secretsKey(SEED)].pendingImport).toBeUndefined()
        })

        it('leaves a tombstoned key alone', () => {
            const state = withRecord(createEmptySyncState('b'), CHILD, {
                status: BackupItemStatus.IGNORED,
            })

            const next = holdAccountsInBackup(state, ['CHILD'], [])

            expect(next.items[recordKey(0)].pendingImport).toBeUndefined()
        })
    })

    describe('deleteFromBackup', () => {
        it('keeps the seed while another record of it is live', async () => {
            const state = withSeed(
                withRecord(withRecord(createEmptySyncState('b'), CHILD), OTHER),
            )

            const { keys } = await deleteFromBackup({
                state,
                address: '0xeth',
                deps: servingRecords(),
            })

            expect(keys).toEqual([recordKey(0)])
        })

        it('deletes the seed with the last record that derives from it', async () => {
            const state = withSeed(withRecord(createEmptySyncState('b'), CHILD))

            const { keys } = await deleteFromBackup({
                state,
                address: '0xeth',
                deps: servingRecords(),
            })

            expect(keys).toEqual([recordKey(0), secretsKey(SEED)])
        })

        it("keeps the seed while a newer client's record may still derive from it", async () => {
            const state = withSeed(
                withRecord(withRecord(createEmptySyncState('b'), CHILD), OTHER),
            )
            const deps = {
                ...servingRecords(),
                decrypt: servingPlaintext({
                    [recordKey(0)]: hdRecord(...CHILD),
                    [recordKey(1)]: {
                        formatVersion: 3,
                        seed: SEED,
                        chains: [
                            {
                                chain: 'algorand',
                                type: 'hdWallet',
                                address: 'OTHER',
                            },
                        ],
                    },
                }),
            }

            const { keys } = await deleteFromBackup({
                state,
                address: '0xeth',
                deps,
            })

            expect(keys).toEqual([recordKey(0)])
        })

        it('deletes the seed when a watched record of the address is listed first', async () => {
            const { keys } = await deleteFromBackup({
                state: withWatchRecordFirst(),
                address: 'CHILD',
                deps: servingRecords(),
            })

            expect(keys).toEqual([watchKey, recordKey(0), secretsKey(SEED)])
        })

        it('deletes a legacy item the record covers', async () => {
            const state = withRecord(createEmptySyncState('b'), CHILD)
            state.items[accountKey('CHILD')] = tracked('CHILD')

            const { keys } = await deleteFromBackup({
                state,
                address: '0xeth',
                deps: servingRecords(),
            })

            expect(keys).toContain(accountKey('CHILD'))
        })
    })

    describe('importFromBackup', () => {
        it('restores every chain of the record in one import', async () => {
            registerFakeBackupAdapter()
            registerAlgorandAccountsAdapter()
            registerEthereumAccountsAdapter()
            registerEthereumBackupChain()
            const state = withSeed(
                withRecord(createEmptySyncState('b'), CHILD, {
                    pendingImport: true,
                }),
            )
            const deps = servingRecords()

            const { state: next } = await importFromBackup({
                state,
                address: '0xeth',
                deps,
            })

            expect(deps.importAccounts).toHaveBeenCalledTimes(1)
            const [pulled] = deps.importAccounts.mock.calls[0]
            expect(pulled.map(account => account.address).sort()).toEqual([
                '0xeth',
                'CHILD',
                SEED,
            ])
            expect(next.items[recordKey(0)]?.pendingImport).toBe(false)
        })

        it("refuses a newer client's record and keeps it held", async () => {
            const state = withRecord(createEmptySyncState('b'), CHILD, {
                pendingImport: true,
            })
            const deps = {
                ...servingRecords(),
                decrypt: servingPlaintext({
                    [recordKey(0)]: { ...hdRecord(...CHILD), formatVersion: 3 },
                }),
            }

            const { state: next, summary } = await importFromBackup({
                state,
                address: '0xeth',
                deps,
            })

            expect(deps.importAccounts).not.toHaveBeenCalled()
            expect(summary.failed).toHaveLength(1)
            expect(next.items[recordKey(0)]?.pendingImport).toBe(true)
        })
    })

    describe('markAccountForBackup', () => {
        it('revives a record whose delete is pending instead of resetting it to version 0', () => {
            const state = withRecord(createEmptySyncState('b'), CHILD, {
                pendingDelete: true,
            })

            const next = markAccountForBackup(state, '0xeth')

            expect(next.items[recordKey(0)]).toMatchObject({
                knownVer: 2,
                pendingDelete: false,
            })
        })

        it('forgets a tombstoned seed when a watched record of the address is listed first', () => {
            const next = markAccountForBackup(
                withWatchRecordFirst({ status: BackupItemStatus.IGNORED }),
                'CHILD',
            )

            expect(next.items).toEqual({})
        })

        it('forgets a tombstoned record and its tombstoned seed', () => {
            const state = withSeed(
                withRecord(createEmptySyncState('b'), CHILD, {
                    status: BackupItemStatus.IGNORED,
                }),
                { status: BackupItemStatus.IGNORED },
            )

            const next = markAccountForBackup(state, '0xeth')

            expect(next.items[recordKey(0)]).toBeUndefined()
            expect(next.items[secretsKey(SEED)]).toBeUndefined()
        })
    })

    describe('forgetReturnedTombstones', () => {
        it('takes the seed along but leaves out the account at the seed address, which never left', () => {
            const ignored = { status: BackupItemStatus.IGNORED }
            const atSeed: [string, string, number] = [SEED, '0xseed', 1]
            const state = withSeed(
                withRecord(
                    withRecord(createEmptySyncState('b'), CHILD, {
                        ...ignored,
                        heldChains: [],
                    }),
                    atSeed,
                    { ...ignored, heldChains: ['algorand'] },
                ),
                // Deleted elsewhere before this device ever read it.
                { ...ignored, address: undefined },
            )
            const recordItem = ([algorand, ethereum, keyIndex]: [
                string,
                string,
                number,
            ]): LocalItem => ({
                key: recordKey(keyIndex),
                type: BackupItemType.ACCOUNT,
                contentHash: 'h',
                payload: hdRecord(algorand, ethereum, keyIndex),
                address: algorand,
                addresses: [algorand, ethereum],
                accountType: 'hdWallet',
            })

            const next = forgetReturnedTombstones(state, [
                recordItem(CHILD),
                recordItem(atSeed),
                {
                    key: secretsKey(SEED),
                    type: BackupItemType.ACCOUNT,
                    contentHash: 's',
                    payload: {
                        type: 'hdSeed',
                        seed: 'aa',
                        entropy: 'bb',
                        address: SEED,
                    },
                    address: SEED,
                    accountType: 'hdSeed',
                },
            ])

            expect(Object.keys(next.items)).toEqual([recordKey(1)])
        })
    })
})
