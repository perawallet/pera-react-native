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
import { testAccount } from '../../__tests__/accountFactory'
import {
    fakeAccountStateSnapshot,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { addressOn, authorityOf } from '../../credentials/accessors'
import { getAllAccountChainStateRows } from '../../db'
import { fetchAndPersistAccount } from '../../sync/account-syncer'
import {
    authorityAddressOf,
    getAccountChainState,
    useAccountChainStateStore,
} from '../accountChainState'
import { hydrateAccountChainStates } from '../hydrateAccountChainStates'
import { recordAuthorities, recordAuthority } from '../recordAuthority'
import { useAccountsStore } from '../store'

const testDb = vi.hoisted(() => ({ current: undefined as unknown }))

vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => testDb.current,
}))

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const slicedAuthority = (address: string): string | null | undefined => {
    const state = getAccountChainState(MAINNET, address)
    return state && authorityAddressOf(state)
}

const storedRows = async (db: Database) =>
    (await getAllAccountChainStateRows({ db })).map(row => ({
        address: row.accountAddress,
        network: row.network,
        isSynced: row.isSynced,
    }))

const syncedSnapshot = (authority?: string) =>
    fakeAccountStateSnapshot(5, {
        chainState: {
            family: 'algorand',
            minBalance: new Decimal(0),
            status: 'Offline',
            totalAssetsOptedIn: 0,
            totalCreatedAssets: 0,
            totalAppsOptedIn: 0,
            ...(authority ? { authAddress: authority } : {}),
        },
    })

describe('recordAuthority', () => {
    let db: Database
    let teardown: () => void
    let isWriteFailing: boolean
    let chain: ReturnType<typeof registerFakeAccountsChain>

    // A cold start: memory is gone, the database and the persisted list stay.
    const restart = async (): Promise<void> => {
        useAccountChainStateStore.getState().resetState()
        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
    }

    beforeEach(async () => {
        chain = registerFakeAccountsChain()
        isWriteFailing = false
        const result = createTestDatabase({
            beforeExec: sql => {
                if (isWriteFailing && sql.startsWith('insert')) {
                    throw new Error('disk full')
                }
            },
        })
        db = result.db
        testDb.current = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        useAccountsStore.getState().resetState()
        useAccountChainStateStore.getState().resetState()
    })

    afterEach(() => {
        teardown()
    })

    it('fills the slice before the row is written', async () => {
        const write = recordAuthority(MAINNET, 'A', 'AUTH')

        expect(slicedAuthority('A')).toBe('AUTH')
        await write
    })

    it('leaves a held slice entry alone', async () => {
        await recordAuthority(MAINNET, 'A', 'SYNCED')

        await recordAuthority(MAINNET, 'A', 'OTHER')

        expect(slicedAuthority('A')).toBe('SYNCED')
    })

    it('records every scope in one call', async () => {
        await recordAuthorities({
            [toScopeKey(MAINNET)]: { A: 'AUTH' },
            [toScopeKey(TESTNET)]: { A: 'T', B: 'T' },
        })

        expect(await storedRows(db)).toEqual([
            { address: 'A', network: toScopeKey(MAINNET), isSynced: false },
            { address: 'A', network: toScopeKey(TESTNET), isSynced: false },
            { address: 'B', network: toScopeKey(TESTNET), isSynced: false },
        ])
    })

    it('holds every address recorded on a network in one call', async () => {
        await recordAuthorities({
            [toScopeKey(MAINNET)]: { A: 'AUTH', B: 'OTHER' },
        })

        expect(slicedAuthority('A')).toBe('AUTH')
        expect(slicedAuthority('B')).toBe('OTHER')
    })

    it('resolves when the row cannot be written, and keeps the slice for the session', async () => {
        isWriteFailing = true

        await expect(
            recordAuthority(MAINNET, 'A', 'AUTH'),
        ).resolves.toBeUndefined()

        expect(slicedAuthority('A')).toBe('AUTH')
        expect(await storedRows(db)).toEqual([])
    })

    it('resolves when the chain has no adapter', async () => {
        await expect(
            recordAuthority(
                { chainId: 'ethereum', networkId: 'mainnet' },
                'A',
                'AUTH',
            ),
        ).resolves.toBeUndefined()
    })

    describe('an account imported offline', () => {
        const account = testAccount('watch')
        const address = addressOn(account, MAINNET) as string

        const importOffline = async (): Promise<void> => {
            await recordAuthority(MAINNET, address, 'AUTH')
            useAccountsStore.getState().addAccounts([account])
        }

        const sync = async (authority?: string): Promise<void> => {
            vi.mocked(chain.adapter.fetchAccountState).mockResolvedValue(
                syncedSnapshot(authority),
            )
            await fetchAndPersistAccount(address, MAINNET)
        }

        it.each([
            ['the same authority', 'AUTH', 'AUTH'],
            ['a different authority', 'OTHER', 'OTHER'],
            ['no authority', undefined, null],
        ])(
            'signs with the recorded authority until a sync brings %s',
            async (_, synced, expected) => {
                await importOffline()
                expect(authorityOf(account, MAINNET)).toBe('AUTH')

                await restart()
                expect(authorityOf(account, MAINNET)).toBe('AUTH')

                await sync(synced)
                expect(authorityOf(account, MAINNET)).toBe(expected)

                await restart()
                expect(authorityOf(account, MAINNET)).toBe(expected)
            },
        )
    })
})
