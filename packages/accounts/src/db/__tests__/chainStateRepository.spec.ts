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

import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    toScopeKey,
    type AccountChainState,
} from '@perawallet/wallet-core-chain-contract'
import {
    upsertAccountChainState,
    getAccountChainStateRow,
    getAllAccountChainStateRows,
    deleteAccountChainState,
    insertRecordedChainStates,
    deleteRecordedChainStates,
} from '../chainStateRepository'

const MAINNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'mainnet',
} as const
const TESTNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'testnet',
} as const

const algorandState = (
    overrides: Partial<Extract<AccountChainState, { family: 'algorand' }>> = {},
): AccountChainState => ({
    family: 'algorand',
    authAddress: 'AUTH1',
    minBalance: new Decimal(100_000),
    status: 'Online',
    totalAssetsOptedIn: 3,
    totalCreatedAssets: 1,
    totalAppsOptedIn: 2,
    ...overrides,
})

describe('account chain state repository', () => {
    let db: Database
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
    })

    afterEach(() => {
        teardown()
    })

    it('round-trips the Algorand variant with its Decimal fields rebuilt', async () => {
        await upsertAccountChainState({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal('18446744073709551615'),
            chainData: algorandState(),
        })

        const row = await getAccountChainStateRow({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
        })

        expect(row).toEqual({
            accountAddress: 'ADDR1',
            nativeBalance: new Decimal('18446744073709551615'),
            chainData: algorandState(),
        })
    })

    it('round-trips a variant with no Algorand fields', async () => {
        await upsertAccountChainState({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(0),
            chainData: { family: 'evm', nonce: { latest: 3, pending: 4 } },
        })

        const row = await getAccountChainStateRow({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
        })

        expect(row?.chainData).toEqual({
            family: 'evm',
            nonce: { latest: 3, pending: 4 },
        })
    })

    it('replaces the row on conflict', async () => {
        await upsertAccountChainState({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(5_000_000),
            chainData: algorandState(),
        })
        const rekeyedBack = algorandState({
            authAddress: undefined,
            status: 'Offline',
        })

        await upsertAccountChainState({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(9_000_000),
            chainData: rekeyedBack,
        })

        const row = await getAccountChainStateRow({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
        })
        expect(row?.nativeBalance).toEqual(new Decimal(9_000_000))
        expect(row?.chainData).toEqual(rekeyedBack)
    })

    it('returns undefined for an unknown account', async () => {
        expect(
            await getAccountChainStateRow({
                db,
                accountAddress: 'NOBODY',
                scope: MAINNET_SCOPE,
            }),
        ).toBeUndefined()
    })

    it('reads every row with its network', async () => {
        for (const [address, scope, balance] of [
            ['ADDR1', MAINNET_SCOPE, 1],
            ['ADDR1', TESTNET_SCOPE, 2],
            ['ADDR2', MAINNET_SCOPE, 3],
            ['ADDR2', TESTNET_SCOPE, 4],
        ] as const) {
            await upsertAccountChainState({
                db,
                accountAddress: address,
                scope,
                nativeBalance: new Decimal(balance),
                chainData: algorandState(),
            })
        }

        const rows = await getAllAccountChainStateRows({ db })

        expect(
            rows
                .map(r => [
                    r.accountAddress,
                    r.network,
                    r.nativeBalance.toString(),
                ])
                .sort(),
        ).toEqual([
            ['ADDR1', toScopeKey(MAINNET_SCOPE), '1'],
            ['ADDR1', toScopeKey(TESTNET_SCOPE), '2'],
            ['ADDR2', toScopeKey(MAINNET_SCOPE), '3'],
            ['ADDR2', toScopeKey(TESTNET_SCOPE), '4'],
        ])
        expect(rows[0].chainData).toEqual(algorandState())
    })

    it('keeps one row per network', async () => {
        await upsertAccountChainState({
            db,
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            nativeBalance: new Decimal(1),
            chainData: algorandState(),
        })

        expect(
            await getAccountChainStateRow({
                db,
                accountAddress: 'ADDR1',
                scope: TESTNET_SCOPE,
            }),
        ).toBeUndefined()
    })

    it('deletes every network row for the account and no other', async () => {
        for (const [address, scope] of [
            ['ADDR1', MAINNET_SCOPE],
            ['ADDR1', TESTNET_SCOPE],
            ['ADDR2', MAINNET_SCOPE],
        ] as const) {
            await upsertAccountChainState({
                db,
                accountAddress: address,
                scope,
                nativeBalance: new Decimal(1),
                chainData: algorandState(),
            })
        }

        await deleteAccountChainState({ db, accountAddress: 'ADDR1' })

        expect(
            await getAccountChainStateRow({
                db,
                accountAddress: 'ADDR1',
                scope: MAINNET_SCOPE,
            }),
        ).toBeUndefined()
        expect(
            await getAccountChainStateRow({
                db,
                accountAddress: 'ADDR1',
                scope: TESTNET_SCOPE,
            }),
        ).toBeUndefined()
        expect(
            await getAccountChainStateRow({
                db,
                accountAddress: 'ADDR2',
                scope: MAINNET_SCOPE,
            }),
        ).toBeDefined()
    })

    describe('recorded states', () => {
        const recorded = (authority: string) => ({
            accountAddress: 'ADDR1',
            scope: MAINNET_SCOPE,
            chainData: algorandState({ authAddress: authority }),
        })

        const storedRows = async () =>
            (await getAllAccountChainStateRows({ db })).map(row => ({
                address: row.accountAddress,
                authAddress:
                    'authAddress' in row.chainData
                        ? row.chainData.authAddress
                        : undefined,
                balance: row.nativeBalance.toString(),
                isSynced: row.isSynced,
            }))

        const record = (authority: string, shouldReplaceRecorded = true) =>
            insertRecordedChainStates({
                db,
                states: [recorded(authority)],
                shouldReplaceRecorded,
            })

        const sync = (authority: string) =>
            upsertAccountChainState({
                db,
                accountAddress: 'ADDR1',
                scope: MAINNET_SCOPE,
                nativeBalance: new Decimal(7),
                chainData: algorandState({ authAddress: authority }),
            })

        it('stores an unsynced row with a zero placeholder balance', async () => {
            await record('A')

            expect(await storedRows()).toEqual([
                {
                    address: 'ADDR1',
                    authAddress: 'A',
                    balance: '0',
                    isSynced: false,
                },
            ])
        })

        it('stays unseen by a read of the synced row', async () => {
            await record('A')

            expect(
                await getAccountChainStateRow({
                    db,
                    accountAddress: 'ADDR1',
                    scope: MAINNET_SCOPE,
                }),
            ).toBeUndefined()
        })

        it('replaces an older record', async () => {
            await record('A')

            await record('B')

            expect((await storedRows())[0].authAddress).toBe('B')
        })

        it('keeps the older record when asked not to replace it', async () => {
            await record('A')

            await record('B', false)

            expect((await storedRows())[0].authAddress).toBe('A')
        })

        it.each([true, false])(
            'never overwrites a synced row, replacing recorded: %s',
            async shouldReplaceRecorded => {
                await sync('SYNCED')

                await record('B', shouldReplaceRecorded)

                expect(await storedRows()).toEqual([
                    {
                        address: 'ADDR1',
                        authAddress: 'SYNCED',
                        balance: '7',
                        isSynced: true,
                    },
                ])
            },
        )

        it('is replaced by a sync, which marks the row synced', async () => {
            await record('A')

            await sync('SYNCED')

            expect(await storedRows()).toEqual([
                {
                    address: 'ADDR1',
                    authAddress: 'SYNCED',
                    balance: '7',
                    isSynced: true,
                },
            ])
        })

        it('writes more states than one statement holds', async () => {
            const states = Array.from({ length: 450 }, (_, index) => ({
                ...recorded('A'),
                accountAddress: `ADDR${index}`,
            }))

            await insertRecordedChainStates({
                db,
                states,
                shouldReplaceRecorded: true,
            })

            expect(await getAllAccountChainStateRows({ db })).toHaveLength(450)
        })

        it('deletes recorded rows of the given accounts, never a synced one', async () => {
            await sync('SYNCED')
            await insertRecordedChainStates({
                db,
                states: [
                    { ...recorded('A'), scope: TESTNET_SCOPE },
                    { ...recorded('A'), accountAddress: 'ADDR2' },
                ],
                shouldReplaceRecorded: true,
            })

            await deleteRecordedChainStates({
                db,
                accountAddresses: ['ADDR1'],
            })

            expect(
                (await getAllAccountChainStateRows({ db })).map(row => [
                    row.accountAddress,
                    row.network,
                ]),
            ).toEqual([
                ['ADDR1', toScopeKey(MAINNET_SCOPE)],
                ['ADDR2', toScopeKey(MAINNET_SCOPE)],
            ])
        })
    })
})
