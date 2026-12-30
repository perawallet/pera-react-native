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
import {
    toScopeKey,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { testAccount } from '../../__tests__/accountFactory'
import {
    fakeAccountsChain,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import { addressOn, authorityOf } from '../../credentials/accessors'
import {
    AccountChainStateSchema,
    getAllAccountChainStateRows,
    upsertAccountChainState,
} from '../../db'
import * as repository from '../../db/chainStateRepository'
import type { WalletAccount } from '../../models'
import { useAccountChainStateStore } from '../accountChainState'
import { hydrateAccountChainStates } from '../hydrateAccountChainStates'
import * as move from '../moveStagedAuthorities'
import { recordAuthority } from '../recordAuthority'
import { useAccountsStore } from '../store'

const testDb = vi.hoisted(() => ({ current: undefined as unknown }))

// `recordAuthority` writes to the app's database.
vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => testDb.current,
}))

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const
const TESTNET = { chainId: 'algorand', networkId: 'testnet' } as const

const addressOf = (account: WalletAccount): string =>
    addressOn(account, MAINNET) as string

describe('hydrateAccountChainStates', () => {
    let db: Database
    let teardown: () => void

    const seedRow = (
        address: string,
        scope: typeof MAINNET,
        authorityAddress: string | null,
    ) =>
        upsertAccountChainState({
            db,
            accountAddress: address,
            scope,
            nativeBalance: new Decimal(1_000_000),
            chainData: {
                family: 'algorand',
                minBalance: new Decimal(100_000),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
                ...(authorityAddress ? { authAddress: authorityAddress } : {}),
            },
        })

    const holdAccount = (): WalletAccount => {
        const account = testAccount('watch')
        useAccountsStore.getState().setAccounts([account])
        return account
    }

    const rowAddresses = async (): Promise<string[]> =>
        (await getAllAccountChainStateRows({ db }))
            .map(row => row.accountAddress)
            .sort()

    // A cold start: memory is gone, the database and the persisted list stay.
    const restart = async (): Promise<void> => {
        useAccountChainStateStore.getState().resetState()
        await useAccountsStore.persist.rehydrate()
        await hydrateAccountChainStates({ db })
    }

    const slicedAddresses = (): string[] =>
        Object.keys(
            useAccountChainStateStore.getState().states[toScopeKey(MAINNET)] ??
                {},
        ).sort()

    beforeEach(async () => {
        registerFakeAccountsChain()
        const result = createTestDatabase()
        db = result.db
        testDb.current = result.db
        teardown = result.teardown
        await runMigrations(db, migrations)
        useAccountsStore.getState().resetState()
        useAccountChainStateStore.getState().resetState()
        await useAccountsStore.persist.rehydrate()
    })

    afterEach(() => {
        vi.restoreAllMocks()
        teardown()
    })

    it("hands the slice each row's chain_data as stored", async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'AUTH')

        await hydrateAccountChainStates({ db })

        expect(
            useAccountChainStateStore.getState().states[toScopeKey(MAINNET)]?.[
                address
            ],
        ).toEqual({
            family: 'algorand',
            minBalance: new Decimal(100_000),
            status: 'Offline',
            totalAssetsOptedIn: 0,
            totalCreatedAssets: 0,
            totalAppsOptedIn: 0,
            authAddress: 'AUTH',
        })
        expect(fakeAccountsChain().adapter.toChainState).not.toHaveBeenCalled()
    })

    it('fills a recorded row too', async () => {
        const account = holdAccount()
        await recordAuthority(TESTNET, addressOf(account), 'LEDGER')

        await restart()

        expect(authorityOf(account, TESTNET)).toBe('LEDGER')
    })

    it('keeps an entry held before hydration', async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'FROM_ROW')
        useAccountChainStateStore
            .getState()
            .setAccountChainState(MAINNET, address, {
                family: 'algorand',
                minBalance: new Decimal(0),
                status: 'Offline',
                totalAssetsOptedIn: 0,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
                authAddress: 'LIVE',
            })

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('LIVE')
    })

    it('skips a row with an unreadable network and hydrates the rest', async () => {
        const account = holdAccount()
        const address = addressOf(account)
        await seedRow(address, MAINNET, 'AUTH')
        await db
            .insert(AccountChainStateSchema)
            .values({
                accountAddress: address,
                scope: 'bogus' as ChainScopeKey,
                nativeBalance: new Decimal(0),
                chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
                updatedAt: Date.now(),
            })
            .run()

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('AUTH')
    })

    it('deletes a recorded row no account holds, such as a candidate never imported', async () => {
        const account = holdAccount()
        await recordAuthority(MAINNET, addressOf(account), 'AUTH')
        await recordAuthority(MAINNET, 'CANDIDATE', 'AUTH')

        await restart()

        expect(await rowAddresses()).toEqual([addressOf(account)])
        expect(slicedAddresses()).toEqual([addressOf(account)])
    })

    it('keeps a synced row no account holds', async () => {
        holdAccount()
        await seedRow('GONE', MAINNET, 'AUTH')

        await hydrateAccountChainStates({ db })

        expect(await rowAddresses()).toEqual(['GONE'])
    })

    it('deletes no recorded row while the accounts store cannot be trusted', async () => {
        await recordAuthority(MAINNET, 'CANDIDATE', 'AUTH')
        useAccountChainStateStore.getState().resetState()
        vi.spyOn(useAccountsStore.persist, 'hasHydrated').mockReturnValue(false)

        await hydrateAccountChainStates({ db })

        expect(await rowAddresses()).toEqual(['CANDIDATE'])
        expect(slicedAddresses()).toEqual(['CANDIDATE'])
    })

    it('moves the staged authorities after the rows are in the slice', async () => {
        const account = holdAccount()
        await seedRow(addressOf(account), MAINNET, 'FROM_ROW')
        useAccountsStore.setState({
            stagedAuthorities: {
                scoped: {
                    [toScopeKey(MAINNET)]: {
                        [addressOf(account)]: 'STAGED',
                    },
                },
                unscoped: {},
            },
        })

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('FROM_ROW')
        expect(useAccountsStore.getState().stagedAuthorities).toBeUndefined()
    })

    it('moves the staged authorities when the abandoned rows cannot be deleted', async () => {
        const account = holdAccount()
        await recordAuthority(MAINNET, 'CANDIDATE', 'AUTH')
        useAccountsStore.setState({
            stagedAuthorities: {
                scoped: {
                    [toScopeKey(MAINNET)]: {
                        [addressOf(account)]: 'STAGED',
                    },
                },
                unscoped: {},
            },
        })
        vi.spyOn(repository, 'deleteRecordedChainStates').mockRejectedValue(
            new Error('delete failed'),
        )

        await hydrateAccountChainStates({ db })

        expect(authorityOf(account, MAINNET)).toBe('STAGED')
        expect(useAccountsStore.getState().stagedAuthorities).toBeUndefined()
    })

    it('neither throws nor moves the staged authorities when the rows cannot be read', async () => {
        const moveStaged = vi.spyOn(move, 'moveStagedAuthorities')
        teardown()

        await expect(hydrateAccountChainStates({ db })).resolves.toBeUndefined()
        expect(useAccountChainStateStore.getState().states).toEqual({})
        expect(moveStaged).not.toHaveBeenCalled()
        teardown = () => {}
    })
})
