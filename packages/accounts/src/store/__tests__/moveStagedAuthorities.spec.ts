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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Decimal } from 'decimal.js'
import {
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import {
    setMigrationOutcomeSink,
    type MigrationOutcomeEvent,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { testAccount } from '../../__tests__/accountFactory'
import { registerFakeAccountsChain } from '../../__tests__/fakeAccountsChain'
import { addressOn, authorityOf } from '../../credentials/accessors'
import { getAllAccountChainStateRows, upsertAccountChainState } from '../../db'
import type { StagedAuthorities, WalletAccount } from '../../models'
import { useAccountChainStateStore } from '../accountChainState'
import { hydrateAccountChainStates } from '../hydrateAccountChainStates'
import { moveStagedAuthorities } from '../moveStagedAuthorities'
import { useAccountsStore } from '../store'

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const
const MOVE_ID = 'accounts-store/settle-authorities'

const addressOf = (account: WalletAccount): string =>
    addressOn(account, MAINNET) as string

describe('moveStagedAuthorities', () => {
    let db: Database
    let teardown: () => void
    let isInsertFailing: boolean
    let insertCount: number
    let events: MigrationOutcomeEvent[]

    // Scoped only, unscoped only, both, and no authority at all.
    const scoped = testAccount('watch', 'SCOPED', { id: 'scoped' })
    const unscoped = testAccount('watch', 'UNSCOPED', { id: 'unscoped' })
    const both = testAccount('watch', 'BOTH', { id: 'both' })
    const plain = testAccount('watch', 'PLAIN', { id: 'plain' })
    const accounts = [scoped, unscoped, both, plain]

    const authorities = {
        [toScopeKey(TESTNET)]: { [addressOf(scoped)]: 'T' },
        [toScopeKey(MAINNET)]: { [addressOf(both)]: 'M' },
    }
    const unscopedAuthorities = {
        [addressOf(unscoped)]: 'U',
        [addressOf(both)]: 'OLD',
    }

    const signers = () =>
        accounts.map(account => [
            account.id,
            authorityOf(account, MAINNET),
            authorityOf(account, TESTNET),
        ])
    // On mainnet, the selected network at the upgrade.
    const expectedSigners = [
        ['scoped', null, 'T'],
        ['unscoped', 'U', null],
        ['both', 'M', null],
        ['plain', null, null],
    ]

    const persistedState = () =>
        JSON.parse(
            getProvider().keyValueStorage.getItem('accounts-store') as string,
        ).state

    const writeV7 = (maps: object): void => {
        getProvider().keyValueStorage.setItem(
            'accounts-store',
            JSON.stringify({
                state: {
                    accounts,
                    selectedAccountId: scoped.id,
                    sortMode: 'manual',
                    manualAccountOrder: accounts.map(account => account.id),
                    launchAccountMode: 'lastUsed',
                    launchAccountId: null,
                    ...maps,
                },
                version: 7,
            }),
        )
    }

    // Emptying memory persists, so the blob is put back before it is read.
    const launch = async (): Promise<void> => {
        const storage = getProvider().keyValueStorage
        const blob = storage.getItem('accounts-store') as string
        useAccountChainStateStore.getState().resetState()
        useAccountsStore.setState({
            accounts: [],
            stagedAuthorities: undefined,
        })
        storage.setItem('accounts-store', blob)
        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
    }

    const stage = (stagedAuthorities: StagedAuthorities): void => {
        useAccountsStore.setState({ accounts, stagedAuthorities })
    }

    const failWritesOf = (key: string) => {
        const storage = getProvider().keyValueStorage
        const original = storage.setItem.bind(storage)
        return vi
            .spyOn(storage, 'setItem')
            .mockImplementation((written, value) => {
                if (written === key) throw new Error('disk full')
                original(written, value)
            })
    }

    const moveEvents = () =>
        events.filter(event => event.migrationId === MOVE_ID)

    beforeEach(async () => {
        registerFakeAccountsChain()
        useNetworkStore.getState().setMode('live')
        isInsertFailing = false
        insertCount = 0
        const result = createTestDatabase({
            beforeExec: sql => {
                if (!sql.startsWith('insert into "account_chain_state"')) return
                if (isInsertFailing) throw new Error('disk full')
                insertCount++
            },
        })
        db = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        useAccountsStore.getState().resetState()
        useAccountChainStateStore.getState().resetState()
        await useAccountsStore.persist.rehydrate()
        events = []
        setMigrationOutcomeSink(event => events.push(event))
    })

    afterEach(() => {
        setMigrationOutcomeSink(null)
        vi.restoreAllMocks()
        teardown()
    })

    it('resolves the same signers on every cold start after the upgrade, with no sync', async () => {
        writeV7({ authorities, unscopedAuthorities })

        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
        expect(signers()).toEqual(expectedSigners)

        await launch()
        expect(signers()).toEqual(expectedSigners)
        await launch()
        expect(signers()).toEqual(expectedSigners)

        for (const field of [
            'authorities',
            'unscopedAuthorities',
            'stagedAuthorities',
        ]) {
            expect(persistedState()).not.toHaveProperty(field)
        }
        expect(moveEvents()).toEqual([])
    })

    it('lets a synced row beat a staged entry', async () => {
        await upsertAccountChainState({
            db,
            accountAddress: addressOf(scoped),
            scope: TESTNET,
            nativeBalance: new Decimal(1),
            chainData: {
                family: 'algorand',
                minBalance: new Decimal(0),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
            },
        })
        writeV7({ authorities })

        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })

        expect(authorityOf(scoped, TESTNET)).toBeNull()
        expect(persistedState()).not.toHaveProperty('stagedAuthorities')
    })

    it('keeps every entry that shares a network, a scoped one winning, without touching the staged object', async () => {
        const staged: StagedAuthorities = {
            scoped: {
                [toScopeKey(MAINNET)]: {
                    [addressOf(scoped)]: 'S',
                    [addressOf(both)]: 'M',
                },
            },
            unscoped: {
                [addressOf(unscoped)]: 'U',
                [addressOf(both)]: 'OLD',
                [addressOf(plain)]: 'P',
            },
        }
        const original = structuredClone(staged)
        stage(staged)

        await moveStagedAuthorities({ db })

        expect(accounts.map(account => authorityOf(account, MAINNET))).toEqual([
            'S',
            'U',
            'M',
            'P',
        ])
        expect(await getAllAccountChainStateRows({ db })).toHaveLength(4)
        expect(staged).toEqual(original)
    })

    it('drops the entries no account holds', async () => {
        stage({
            scoped: { [toScopeKey(TESTNET)]: { GONE: 'T' } },
            unscoped: { ALSO_GONE: 'U' },
        })

        await moveStagedAuthorities({ db })

        expect(await getAllAccountChainStateRows({ db })).toEqual([])
        expect(useAccountsStore.getState().stagedAuthorities).toBeUndefined()
    })

    it('drops nothing while the accounts store cannot be trusted', async () => {
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(false)
        useAccountsStore.setState({
            accounts: [],
            stagedAuthorities: {
                scoped: { [toScopeKey(TESTNET)]: { HELD_LATER: 'T' } },
                unscoped: { ALSO_LATER: 'U' },
            },
        })

        await moveStagedAuthorities({ db })

        expect(
            (await getAllAccountChainStateRows({ db })).map(
                row => row.accountAddress,
            ),
        ).toEqual(['HELD_LATER'])
        expect(useAccountsStore.getState().stagedAuthorities).toEqual({
            scoped: {},
            unscoped: { ALSO_LATER: 'U' },
        })
    })

    it('keeps staged the entries on a scope this build cannot place', async () => {
        const unreadable = {
            bogus: { [addressOf(plain)]: 'B' },
            'ethereum/mainnet': { [addressOf(plain)]: 'E' },
        }
        stage({
            scoped: {
                ...unreadable,
                [toScopeKey(TESTNET)]: { [addressOf(scoped)]: 'T' },
            } as StagedAuthorities['scoped'],
            unscoped: {},
        })

        await moveStagedAuthorities({ db })

        expect(useAccountsStore.getState().stagedAuthorities).toEqual({
            scoped: unreadable,
            unscoped: {},
        })
        expect(authorityOf(scoped, TESTNET)).toBe('T')
    })

    it('writes nothing when nothing is staged', async () => {
        useAccountsStore.setState({ accounts })
        const setItem = vi.spyOn(getProvider().keyValueStorage, 'setItem')

        await moveStagedAuthorities({ db })

        expect(setItem).not.toHaveBeenCalled()
        expect(insertCount).toBe(0)
    })

    it('keeps the field when the rows cannot be written, and moves it on the next launch', async () => {
        isInsertFailing = true
        writeV7({ authorities, unscopedAuthorities })

        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })

        expect(signers()).toEqual(expectedSigners)
        expect(persistedState()).toHaveProperty('stagedAuthorities')
        expect(moveEvents()).toEqual([
            expect.objectContaining({
                mechanism: 'persisted-store',
                operation: 'run',
                outcome: 'failed',
                reason: 'write-failed',
            }),
        ])

        isInsertFailing = false
        await launch()

        expect(signers()).toEqual(expectedSigners)
        expect(persistedState()).not.toHaveProperty('stagedAuthorities')
        expect(await getAllAccountChainStateRows({ db })).toHaveLength(3)
    })

    it("reports a failed write when the accounts store can't save the move", async () => {
        stage({ scoped: authorities, unscoped: unscopedAuthorities })
        failWritesOf('accounts-store')

        await expect(moveStagedAuthorities({ db })).rejects.toThrow('disk full')

        expect(signers()).toEqual(expectedSigners)
        expect(moveEvents()).toEqual([
            expect.objectContaining({
                outcome: 'failed',
                reason: 'write-failed',
            }),
        ])
    })

    it('keeps an unscoped entry on its network when the selected one changes', async () => {
        writeV7({ unscopedAuthorities })
        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
        useNetworkStore.getState().setMode('developer')

        await launch()

        expect(authorityOf(unscoped, MAINNET)).toBe('U')
        expect(authorityOf(unscoped, TESTNET)).toBeNull()
    })

    it('files an unscoped entry under one network when the app dies before the field is cleared', async () => {
        writeV7({ unscopedAuthorities })
        await useAccountsStore.persist.rehydrate()
        const storage = getProvider().keyValueStorage
        const original = storage.setItem.bind(storage)
        // Nothing written after the insert reaches disk.
        const setItem = vi
            .spyOn(storage, 'setItem')
            .mockImplementation((key, value) => {
                if (insertCount === 0) original(key, value)
            })
        await hydrateAccountChainStates({ db })
        setItem.mockRestore()
        expect(persistedState()).toHaveProperty('stagedAuthorities')
        useNetworkStore.getState().setMode('developer')

        await launch()

        expect(authorityOf(unscoped, MAINNET)).toBe('U')
        expect(authorityOf(unscoped, TESTNET)).toBeNull()
        expect(persistedState()).not.toHaveProperty('stagedAuthorities')
    })
})
