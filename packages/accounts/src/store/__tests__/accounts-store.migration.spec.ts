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

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { AccountChains, WalletAccount } from '../../models'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import {
    MAINNET_SCOPE,
    TESTNET_SCOPE,
    type FakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import {
    buildTestAccount,
    TEST_CUSTODY,
    testAccount,
    type TestCustody,
} from '../../__tests__/accountFactory'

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

const STORE_KEY = 'accounts-store'

const account = (
    custody: TestCustody,
    address: string,
    overrides: Partial<WalletAccount> = {},
): WalletAccount => testAccount(custody, address, { id: address, ...overrides })

const on = (
    custody: TestCustody,
    id: string,
    chains: AccountChains,
): WalletAccount => buildTestAccount(TEST_CUSTODY[custody], chains, { id })

describe('accounts store migrations', () => {
    let fake: FakeAccountsChain

    // The store and the migration read the registry their own module graph
    // imports, so all are re-imported together after every reset.
    const resetFakeChain = async () => {
        vi.resetModules()
        const { registerFakeAccountsChain } =
            await import('../../__tests__/fakeAccountsChain')
        fake = registerFakeAccountsChain()
    }
    const loadStore = async () => {
        await resetFakeChain()
        return import('../store')
    }

    beforeEach(async () => {
        getProvider().keyValueStorage.removeItem(STORE_KEY)
        await resetFakeChain()
    })

    describe('v5 migration', () => {
        // Records in the fake chain's legacy shape: a top-level address, a
        // `keyPairId` marking a local key, authority beside them.
        const legacyRecords = () => [
            { id: 'a', name: 'Alpha', address: 'A-ADDR', keyPairId: 'k-a' },
            {
                id: 'h',
                address: 'H-ADDR',
                authority: 'AUTH',
                authorityByScope: { [toScopeKey(MAINNET_SCOPE)]: 'AUTH' },
                custody: TEST_CUSTODY.hardware,
            },
            { id: 'w', address: 'W-ADDR' },
            // Nothing the registered chain decodes.
            { id: 'undecodable', somethingElse: true },
        ]
        const legacyState = () => ({
            accounts: legacyRecords(),
            selectedAccountAddress: 'H-ADDR',
            sortMode: 'alphabeticalAsc',
            manualAccountOrder: ['W-ADDR', 'GONE-ADDR', 'A-ADDR', 'H-ADDR'],
            launchAccountMode: 'specific',
            launchAccountAddress: 'A-ADDR',
        })
        const PRE_RECORD = { enabledAt: 0, enabledBy: 'created' } as const
        const migratedAccounts: WalletAccount[] = [
            {
                id: 'a',
                name: 'Alpha',
                custody: { kind: 'local', seed: TEST_CUSTODY.local.seed },
                chains: {
                    algorand: {
                        address: 'A-ADDR',
                        keyPairId: 'k-a',
                        ...PRE_RECORD,
                    },
                },
            },
            {
                id: 'h',
                name: 'Ledger Account #1',
                custody: TEST_CUSTODY.hardware,
                chains: { algorand: { address: 'H-ADDR', ...PRE_RECORD } },
            },
            {
                id: 'w',
                name: 'W-ADDR',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'W-ADDR', ...PRE_RECORD } },
            },
        ]
        const migratedState = {
            accounts: migratedAccounts,
            selectedAccountId: 'h',
            sortMode: 'alphabeticalAsc',
            manualAccountOrder: ['w', 'a', 'h'],
            launchAccountMode: 'specific',
            launchAccountId: 'a',
            stagedAuthorities: {
                scoped: {
                    [toScopeKey(MAINNET_SCOPE)]: { 'H-ADDR': 'AUTH' },
                },
                unscoped: {},
            },
        }

        test.each([2, 3, 4])(
            'decodes every v%s record through the registered chain, keyed by id',
            async version => {
                const { migrateAccountsState } =
                    await import('../accounts-store.migration')
                const records = legacyRecords()

                const migrated = migrateAccountsState(
                    { ...legacyState(), accounts: records },
                    version,
                )

                expect(migrated).toStrictEqual({
                    ...migratedState,
                    preservedRecords: [
                        {
                            raw: JSON.stringify(records[3]),
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                    ],
                })
                for (const record of records) {
                    expect(
                        fake.adapter.decodeLegacyRecord,
                    ).toHaveBeenCalledWith(record)
                }
                expect(fake.adapter.decodeLegacyAuthority).toHaveBeenCalledWith(
                    records[1],
                )
            },
        )

        test("files the authority the chain decodes from each record under the record's address", async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    accounts: [
                        {
                            id: 'm',
                            address: 'M-ADDR',
                            authorityByScope: {
                                [toScopeKey(TESTNET_SCOPE)]: 'T',
                            },
                        },
                        { id: 's', address: 'S-ADDR', authority: 'S' },
                        // Dropped with its record: no chain entry to file it under.
                        { id: 'x', authority: 'X' },
                    ],
                },
                3,
            )

            for (const migratedAccount of migrated.accounts) {
                expect(migratedAccount).not.toHaveProperty('authority')
                expect(migratedAccount).not.toHaveProperty('authorityByScope')
            }
            expect(migrated.stagedAuthorities).toEqual({
                scoped: { [toScopeKey(TESTNET_SCOPE)]: { 'M-ADDR': 'T' } },
                unscoped: { 'S-ADDR': 'S' },
            })
        })

        test('keeps the authority maps a v4 payload persisted, its entries winning over the record fields', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const held = {
                [toScopeKey(MAINNET_SCOPE)]: {
                    'H-ADDR': 'HELD',
                    'W-ADDR': 'W',
                },
            }

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    authorities: held,
                    unscopedAuthorities: { 'A-ADDR': 'U' },
                },
                4,
            )

            expect(migrated.stagedAuthorities).toEqual({
                scoped: held,
                unscoped: { 'A-ADDR': 'U' },
            })
            expect(migrated).not.toHaveProperty('authorities')
            expect(migrated).not.toHaveProperty('unscopedAuthorities')
        })

        test('keeps a record no adapter decodes when it already holds only custody and chain entries', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const current = {
                id: 'e',
                custody: { kind: 'local', seed: null },
                chains: { ethereum: { address: '0xabc', keyPairId: 'raw' } },
            }

            const { accounts } = migrateAccountsState(
                { ...legacyState(), accounts: [current] },
                4,
            )

            expect(accounts).toStrictEqual([
                {
                    ...current,
                    name: '0xabc',
                    chains: {
                        ethereum: {
                            address: '0xabc',
                            keyPairId: 'raw',
                            ...PRE_RECORD,
                        },
                    },
                },
            ])
        })

        test('leaves no legacy key on the migrated accounts or state', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            const migrated = migrateAccountsState(legacyState(), 3)

            for (const key of [
                'selectedAccountAddress',
                'launchAccountAddress',
            ]) {
                expect(migrated).not.toHaveProperty(key)
            }
            for (const migratedAccount of migrated.accounts) {
                for (const key of [
                    'address',
                    'keyPairId',
                    'type',
                    'hardwareDetails',
                    'hdWalletDetails',
                    'multisigDetails',
                ]) {
                    expect(migratedAccount).not.toHaveProperty(key)
                }
            }
        })

        test('decodes v0 and v1 records from their legacy fields, ignoring a stored custody', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const v1Records = legacyRecords().map(record => ({
                ...record,
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'STALE' } },
                provenance: { kind: 'stale' },
            }))

            for (const version of [0, 1]) {
                const { accounts } = migrateAccountsState(
                    { ...legacyState(), accounts: structuredClone(v1Records) },
                    version,
                )

                // The hardware custody record `h` stored is dropped: it
                // decodes as the address-only record it is underneath.
                expect(accounts.map(a => a.custody.kind)).toEqual([
                    'local',
                    'watch',
                    'watch',
                ])
                expect(accounts[1].chains).toEqual({
                    algorand: { address: 'H-ADDR', ...PRE_RECORD },
                })
            }
        })

        test.each([2, 3, 4])(
            'gives a v%s record persisted without an id one derived from its address, and keeps what pointed at it',
            async version => {
                const { migrateAccountsState } =
                    await import('../accounts-store.migration')

                const migrated = migrateAccountsState(
                    {
                        ...legacyState(),
                        accounts: [
                            ...legacyRecords(),
                            { address: 'NO-ID', keyPairId: 'k-n' },
                            { id: '', address: 'EMPTY-ID' },
                        ],
                        selectedAccountAddress: 'NO-ID',
                        manualAccountOrder: ['NO-ID', 'A-ADDR', 'EMPTY-ID'],
                        launchAccountAddress: 'EMPTY-ID',
                    },
                    version,
                )

                const noId = migrated.accounts.find(
                    a => a.chains.algorand?.address === 'NO-ID',
                )
                const emptyId = migrated.accounts.find(
                    a => a.chains.algorand?.address === 'EMPTY-ID',
                )
                expect(noId).toMatchObject({
                    custody: { kind: 'local' },
                    chains: { algorand: { keyPairId: 'k-n' } },
                })
                expect(noId?.id).toBe('legacy:algorand:NO-ID')
                expect(emptyId?.id).toBe('legacy:algorand:EMPTY-ID')
                expect(new Set(migrated.accounts.map(a => a.id)).size).toBe(
                    migrated.accounts.length,
                )
                expect(migrated.accounts.map(a => a.id)).not.toContain('')
                expect(migrated.selectedAccountId).toBe(noId?.id)
                expect(migrated.manualAccountOrder).toEqual([
                    noId?.id,
                    'a',
                    emptyId?.id,
                ])
                expect(migrated.launchAccountId).toBe(emptyId?.id)
                expect(migrated.launchAccountMode).toBe('specific')
            },
        )

        test('derives the same ids wherever it runs, and distinct ones for a repeated address', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const payload = () => ({
                ...legacyState(),
                accounts: [
                    { address: 'TWICE', keyPairId: 'k-1' },
                    { address: 'TWICE' },
                    { id: 'legacy:algorand:TAKEN', address: 'OTHER' },
                    { address: 'TAKEN' },
                ],
            })

            const first = migrateAccountsState(payload(), 4)
            const second = migrateAccountsState(payload(), 4)

            expect(first.accounts.map(a => a.id)).toEqual([
                'legacy:algorand:TWICE',
                'legacy:algorand:TWICE:2',
                'legacy:algorand:TAKEN',
                'legacy:algorand:TAKEN:2',
            ])
            expect(second).toStrictEqual(first)
        })

        test('skips a chain adapter that decodes no legacy records', async () => {
            const { accountsChainAdapters } =
                await import('../../chain-adapter')
            accountsChainAdapters.reset()
            accountsChainAdapters.register({
                ...fake.adapter,
                decodeLegacyRecord: undefined,
            })
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const current = on('watch', 'current', {
                algorand: { address: 'CURRENT' },
            })

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    accounts: [...legacyRecords(), current],
                },
                4,
            )

            expect(migrated.accounts).toEqual([current])
        })

        test('falls back to lastUsed when the launch pin names no surviving account', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            const migrated = migrateAccountsState(
                { ...legacyState(), launchAccountAddress: 'GONE-ADDR' },
                3,
            )

            expect(migrated.launchAccountMode).toBe('lastUsed')
            expect(migrated.launchAccountId).toBeNull()
        })

        test('persisted v8 state is not migrated again', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            expect(migrateAccountsState(migratedState, 8)).toBe(migratedState)
        })

        test('stays at its defaults, and writes nothing back, until rehydrateAccountsStore runs', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)

            const module = await loadStore()

            expect(module.useAccountsStore.persist.hasHydrated()).toBe(false)
            expect(module.useAccountsStore.getState().accounts).toEqual([])
            expect(fake.adapter.decodeLegacyRecord).not.toHaveBeenCalled()
            expect(getProvider().keyValueStorage.getItem(STORE_KEY)).toBe(
                persisted,
            )

            await module.rehydrateAccountsStore()

            expect(module.useAccountsStore.persist.hasHydrated()).toBe(true)
            expect(module.useAccountsStore.getState()).toMatchObject(
                migratedState,
            )
        })

        test('drops a write made before hydration, then persists the migrated state', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
            const module = await loadStore()

            module.useAccountsStore.getState().setAccounts([])

            expect(getProvider().keyValueStorage.getItem(STORE_KEY)).toBe(
                persisted,
            )

            await module.rehydrateAccountsStore()

            const written = JSON.parse(
                getProvider().keyValueStorage.getItem(STORE_KEY) as string,
            )
            expect(written).toMatchObject({ version: 8, state: migratedState })

            const added = account('watch', 'NEW-ADDR')
            module.useAccountsStore
                .getState()
                .setAccounts([...migratedAccounts, added])

            expect(
                JSON.parse(
                    getProvider().keyValueStorage.getItem(STORE_KEY) as string,
                ).state.accounts,
            ).toContainEqual(added)
        })

        test('quarantines the payload, rather than letting the next write erase it, when the migration throws', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
            const module = await loadStore()
            vi.mocked(fake.adapter.decodeLegacyRecord!).mockImplementation(
                () => {
                    throw new Error('decoder broke')
                },
            )

            await module.rehydrateAccountsStore()
            module.useAccountsStore
                .getState()
                .setAccounts([account('watch', 'NEW-ADDR')])

            const { readQuarantinedStates } =
                await import('@perawallet/wallet-core-shared')
            expect(
                readQuarantinedStates(getProvider().keyValueStorage, STORE_KEY),
            ).toEqual([
                expect.objectContaining({
                    reason: 'migrate-failed',
                    raw: persisted,
                }),
            ])
        })

        test('hydrating a legacy payload twice yields identical state', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: legacyState(), version: 0 }),
            )

            const first = await loadStore()
            await first.rehydrateAccountsStore()
            const firstState = first.useAccountsStore.getState()

            const second = await loadStore()
            await second.rehydrateAccountsStore()

            expect(second.useAccountsStore.getState().accounts).toEqual(
                firstState.accounts,
            )
            expect(second.useAccountsStore.getState().selectedAccountId).toBe(
                firstState.selectedAccountId,
            )
            expect(second.useAccountsStore.getState().preservedRecords).toEqual(
                firstState.preservedRecords,
            )
        })

        describe('records the migration cannot carry over intact', () => {
            // The reporter's buffer lives in the shared package, which
            // `vi.resetModules` does not reload: earlier tests' events wait in it.
            beforeEach(async () => {
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                setMigrationOutcomeSink(() => {})
            })

            afterEach(async () => {
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                setMigrationOutcomeSink(null)
            })

            const decodable = {
                id: 'a',
                name: 'Alpha',
                address: 'A-ADDR',
                keyPairId: 'k-a',
            }
            const downgraded = {
                id: 'd',
                address: 'D-ADDR',
                keyPairId: 'k-d',
                downgrade: true,
            }
            const undecodable = { id: 'u', somethingElse: true }
            const payloadOf = (accounts: unknown[], version = 3) =>
                JSON.stringify({
                    state: {
                        accounts,
                        sortMode: 'manual',
                        manualAccountOrder: [],
                    },
                    version,
                })

            test('keeps the stored blob, both records and the counts, and surfaces the downgraded account', async () => {
                const persisted = payloadOf([
                    decodable,
                    downgraded,
                    undecodable,
                ])
                getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
                const module = await loadStore()
                const {
                    readSnapshot,
                    setMigrationOutcomeSink,
                    snapshotKeyFor,
                } = await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                const expectedRecords = [
                    {
                        raw: JSON.stringify(downgraded),
                        storedVersion: 3,
                        reason: 'downgraded',
                        accountId: 'd',
                    },
                    {
                        raw: JSON.stringify(undecodable),
                        storedVersion: 3,
                        reason: 'undecodable',
                    },
                ]
                const snapshot = readSnapshot(
                    getProvider().keyValueStorage,
                    snapshotKeyFor(STORE_KEY),
                )
                expect(snapshot).toMatchObject({
                    status: 'read',
                    value: { entries: { [STORE_KEY]: persisted } },
                })
                expect(
                    module.useAccountsStore.getState().preservedRecords,
                ).toEqual(expectedRecords)
                expect(
                    JSON.parse(
                        getProvider().keyValueStorage.getItem(
                            STORE_KEY,
                        ) as string,
                    ).state.preservedRecords,
                ).toEqual(expectedRecords)
                expect(
                    module.useAccountsStore
                        .getState()
                        .accounts.map(a => [a.id, a.custody.kind]),
                ).toEqual([
                    ['a', 'local'],
                    ['d', 'watch'],
                ])
                const { accountIdsNeedingAttention } =
                    await import('../preservedRecords')
                expect(
                    accountIdsNeedingAttention(
                        module.useAccountsStore.getState(),
                    ),
                ).toEqual(['d'])
                expect(
                    sink.mock.calls
                        .map(([event]) => event)
                        .filter(event => event.operation === 'run'),
                ).toEqual([
                    {
                        mechanism: 'persisted-store',
                        migrationId: 'accounts-store/v8',
                        operation: 'run',
                        outcome: 'applied',
                        counts: { seen: 3, downgraded: 1, failed: 1 },
                    },
                ])
            })

            test('keeps every record when none decodes', async () => {
                getProvider().keyValueStorage.setItem(
                    STORE_KEY,
                    payloadOf([undecodable, { id: 'v', other: 1 }]),
                )
                const module = await loadStore()
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                const state = module.useAccountsStore.getState()
                expect(state.accounts).toEqual([])
                expect(state.preservedRecords.map(r => r.reason)).toEqual([
                    'undecodable',
                    'undecodable',
                ])
                expect(sink).toHaveBeenCalledWith(
                    expect.objectContaining({
                        counts: { seen: 2, downgraded: 0, failed: 2 },
                    }),
                )
            })

            test.each([0, 1])(
                'keeps a v%s entry as it was persisted, custody fields included, and a null entry',
                async version => {
                    const stale = {
                        ...undecodable,
                        custody: { kind: 'watch' },
                        provenance: { kind: 'stale' },
                    }
                    getProvider().keyValueStorage.setItem(
                        STORE_KEY,
                        payloadOf([decodable, null, stale], version),
                    )
                    const module = await loadStore()

                    await module.rehydrateAccountsStore()

                    expect(
                        module.useAccountsStore.getState().preservedRecords,
                    ).toEqual([
                        {
                            raw: 'null',
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                        {
                            raw: JSON.stringify(stale),
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                    ])
                    expect(
                        module.useAccountsStore
                            .getState()
                            .accounts.map(a => a.id),
                    ).toEqual(['a'])
                },
            )

            test('carries the preserved records through a later migration of the same store', async () => {
                const preserved = {
                    raw: JSON.stringify(undecodable),
                    storedVersion: 3,
                    reason: 'undecodable',
                }
                getProvider().keyValueStorage.setItem(
                    STORE_KEY,
                    JSON.stringify({
                        state: {
                            accounts: [],
                            preservedRecords: [preserved],
                        },
                        version: 6,
                    }),
                )
                const module = await loadStore()
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                expect(
                    module.useAccountsStore.getState().preservedRecords,
                ).toEqual([preserved])
                expect(sink).toHaveBeenCalledWith(
                    expect.objectContaining({
                        counts: { seen: 0, downgraded: 0, failed: 0 },
                    }),
                )
            })
        })
    })

    describe('v6 migration', () => {
        const v5State = () => ({
            accounts: [
                {
                    id: 'hd',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD-ALGO', keyPairId: 'k-hd' },
                        ethereum: { address: '0xhd', keyPairId: 'k-hd-eth' },
                    },
                },
                {
                    id: 'w',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'W-ADDR' } },
                },
            ],
            selectedAccountId: 'hd',
            sortMode: 'manual',
            manualAccountOrder: ['hd', 'w'],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
        })
        const stampedAccounts = [
            {
                id: 'hd',
                name: 'Account #1',
                custody: TEST_CUSTODY.hd,
                chains: {
                    algorand: {
                        address: 'HD-ALGO',
                        keyPairId: 'k-hd',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                    ethereum: {
                        address: '0xhd',
                        keyPairId: 'k-hd-eth',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
            {
                id: 'w',
                name: 'W-ADDR',
                custody: { kind: 'watch' },
                chains: {
                    algorand: {
                        address: 'W-ADDR',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
        ]

        test('records every entry persisted at v5 as enabled at creation, keeping the rest of the state', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            expect(migrateAccountsState(v5State(), 5)).toStrictEqual({
                ...v5State(),
                accounts: stampedAccounts,
            })
        })

        test('writes the same record on every run', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            expect(migrateAccountsState(v5State(), 5)).toStrictEqual(
                migrateAccountsState(v5State(), 5),
            )
        })

        test('keeps every entry enabled across two cold starts with no sync in between', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v5State(), version: 5 }),
            )

            const first = await loadStore()
            await first.rehydrateAccountsStore()
            expect(first.useAccountsStore.getState().accounts).toStrictEqual(
                stampedAccounts,
            )

            const second = await loadStore()
            await second.rehydrateAccountsStore()

            expect(second.useAccountsStore.getState().accounts).toStrictEqual(
                stampedAccounts,
            )
            expect(
                JSON.parse(
                    getProvider().keyValueStorage.getItem(STORE_KEY) as string,
                ),
            ).toMatchObject({
                version: 8,
                state: { accounts: stampedAccounts },
            })
        })
    })
    describe('v7 migration', () => {
        const v6State = () => ({
            accounts: [
                {
                    id: 'named',
                    name: 'Account #3',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'N-ADDR' } },
                },
                {
                    id: 'hd',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD-ALGO', keyPairId: 'k-hd' },
                    },
                },
                {
                    id: 'ledger',
                    custody: TEST_CUSTODY.hardware,
                    chains: { algorand: { address: 'L-ADDR' } },
                },
                {
                    id: 'address-named-hd',
                    name: 'HD2-ALGO',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD2-ALGO', keyPairId: 'k-hd2' },
                    },
                },
                {
                    id: 'blank',
                    name: '',
                    custody: { kind: 'watch' },
                    chains: {
                        ethereum: { address: '0xblank' },
                        algorand: { address: 'B-ADDR' },
                    },
                },
                {
                    id: 'shared',
                    custody: { kind: 'multisig' },
                    chains: { algorand: { address: 'S-ADDR' } },
                },
            ],
            selectedAccountId: 'named',
            sortMode: 'manual',
            manualAccountOrder: ['named', 'hd', 'ledger'],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
        })

        test('stores the name each unnamed account showed, keeps every given name and the rest of the state', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            const migrated = migrateAccountsState(v6State(), 6)

            const before = v6State().accounts
            expect(migrated).toStrictEqual({
                ...v6State(),
                accounts: [
                    before[0],
                    { ...before[1], name: 'Account #4' },
                    { ...before[2], name: 'Ledger Account #1' },
                    before[3],
                    { ...before[4], name: 'B-ADDR' },
                    { ...before[5], name: 'S-ADDR' },
                ],
            })
        })

        test('writes the same names on every run', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            expect(migrateAccountsState(v6State(), 6)).toStrictEqual(
                migrateAccountsState(v6State(), 6),
            )
        })
    })

    describe('v8 migration', () => {
        const v7State = (
            maps: {
                authorities?: Record<string, Record<string, string>>
                unscopedAuthorities?: Record<string, string>
            } = {},
        ) => ({
            accounts: [account('watch', 'A-ADDR', { name: 'Alpha' })],
            selectedAccountId: null,
            sortMode: 'manual',
            manualAccountOrder: [],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
            ...maps,
        })
        const maps = {
            authorities: { [toScopeKey(TESTNET_SCOPE)]: { 'A-ADDR': 'T' } },
            unscopedAuthorities: { 'A-ADDR': 'U' },
        }
        const staged = {
            scoped: maps.authorities,
            unscoped: maps.unscopedAuthorities,
        }
        const persistedState = () =>
            JSON.parse(
                getProvider().keyValueStorage.getItem(STORE_KEY) as string,
            ).state

        test('moves both maps into one staged field, keeping the rest', async () => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')
            const before = v7State(maps)

            expect(migrateAccountsState(before, 7)).toStrictEqual({
                ...v7State(),
                accounts: before.accounts,
                stagedAuthorities: staged,
            })
        })

        test.each([
            ['absent', {}],
            ['empty', { authorities: {}, unscopedAuthorities: {} }],
            [
                'holding an empty scope',
                { authorities: { [toScopeKey(TESTNET_SCOPE)]: {} } },
            ],
        ])('stages nothing when the maps are %s', async (_, empty) => {
            const { migrateAccountsState } =
                await import('../accounts-store.migration')

            const migrated = migrateAccountsState(v7State(empty), 7)

            expect(migrated).not.toHaveProperty('stagedAuthorities')
            expect(migrated).not.toHaveProperty('authorities')
            expect(migrated).not.toHaveProperty('unscopedAuthorities')
        })

        test('persists the staged field and neither map', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v7State(maps), version: 7 }),
            )
            const module = await loadStore()

            await module.rehydrateAccountsStore()

            expect(persistedState().stagedAuthorities).toEqual(staged)
            expect(persistedState()).not.toHaveProperty('authorities')
            expect(persistedState()).not.toHaveProperty('unscopedAuthorities')
        })

        test('a store written by the current build loads unchanged', async () => {
            const written = {
                state: {
                    accounts: [
                        {
                            id: 'hd',
                            name: 'Main',
                            custody: TEST_CUSTODY.hd,
                            chains: {
                                algorand: {
                                    address: 'HD-ALGO',
                                    keyPairId: 'k-hd',
                                    enabledAt: 1,
                                    enabledBy: 'user',
                                },
                            },
                        },
                        {
                            id: 'w',
                            name: 'Cold',
                            custody: { kind: 'watch' },
                            chains: {
                                algorand: {
                                    address: 'W-ADDR',
                                    enabledAt: 2,
                                    enabledBy: 'created',
                                },
                            },
                        },
                    ],
                    selectedAccountId: 'w',
                    sortMode: 'alphabeticalAsc',
                    manualAccountOrder: ['w', 'hd'],
                    launchAccountMode: 'specific',
                    launchAccountId: 'hd',
                    stagedAuthorities: {
                        scoped: {
                            [toScopeKey(TESTNET_SCOPE)]: { 'W-ADDR': 'AUTH' },
                        },
                        unscoped: { 'HD-ALGO': 'OLD' },
                    },
                    connectionRevokedThrough: { 'W-ADDR': 1000 },
                    preservedRecords: [
                        {
                            raw: '{"id":"u"}',
                            storedVersion: 3,
                            reason: 'undecodable',
                        },
                    ],
                },
                version: 8,
            }
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify(written),
            )

            for (let coldStart = 0; coldStart < 2; coldStart++) {
                const module = await loadStore()
                await module.rehydrateAccountsStore()

                expect(module.useAccountsStore.getState()).toMatchObject(
                    written.state,
                )
                expect(
                    JSON.parse(
                        getProvider().keyValueStorage.getItem(
                            STORE_KEY,
                        ) as string,
                    ),
                ).toStrictEqual(written)
            }
        })

        test('loses the staged field on reset', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v7State(maps), version: 7 }),
            )
            const module = await loadStore()
            await module.rehydrateAccountsStore()

            module.useAccountsStore.getState().resetState()

            expect(
                module.useAccountsStore.getState().stagedAuthorities,
            ).toBeUndefined()
            expect(persistedState()).not.toHaveProperty('stagedAuthorities')
        })
    })
})
