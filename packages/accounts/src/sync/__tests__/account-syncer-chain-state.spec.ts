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
    clearDatabase,
    DatabaseClearedError,
    runMigrations,
    migrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import { logger } from '@perawallet/wallet-core-shared'
import {
    ensureAccountFetched,
    fetchAndPersistAccount,
    subscribeToAccountChanges,
} from '../account-syncer'
import type { AccountStateSnapshot } from '../../chain-adapter'
import { getAccountChainStateRow, getAccountHoldings } from '../../db'
import {
    getAccountChainState,
    useAccountChainStateStore,
} from '../../store/accountChainState'
import {
    fakeAccountsChain,
    MAINNET_SCOPE,
    registerFakeNativeAsset,
} from '../../__tests__/fakeAccountsChain'

const testDb = vi.hoisted(() => ({ current: null as Database | null }))

vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => testDb.current,
}))

vi.mock('@perawallet/wallet-core-assets', () => ({
    findNativeAsset: () => ({ assetId: '0' }),
    fetchAndPersistAssets: vi.fn().mockResolvedValue(undefined),
    fetchAndPersistPrices: vi.fn().mockResolvedValue(undefined),
}))

const snapshot = (
    overrides: Partial<AccountStateSnapshot> = {},
): AccountStateSnapshot => ({
    nativeBalanceBaseUnits: new Decimal(1_500_000),
    chainState: {
        family: 'algorand',
        authAddress: 'REKEY_ADDR',
        minBalance: new Decimal(200_000),
        status: 'Online',
        totalAssetsOptedIn: 2,
        totalCreatedAssets: 1,
        totalAppsOptedIn: 1,
    },
    holdings: [{ assetId: '0', amount: new Decimal(1_500_000) }],
    observedCursor: null,
    ...overrides,
})

const readRow = async () => {
    const row = await getAccountChainStateRow({
        accountAddress: 'ADDR1',
        scope: MAINNET_SCOPE,
    })
    if (!row) throw new Error('missing row')
    return row
}

describe('fetchAndPersistAccount chain-state row', () => {
    let teardown: () => void

    beforeEach(async () => {
        registerFakeNativeAsset()
        const result = createTestDatabase()
        testDb.current = result.db
        teardown = result.teardown
        await runMigrations(result.db, migrations)
        vi.mocked(fakeAccountsChain().adapter.fetchAccountState)
            .mockReset()
            .mockResolvedValue(snapshot())
        useAccountChainStateStore.getState().resetState()
    })

    afterEach(() => {
        teardown()
        testDb.current = null
    })

    it('persists nativeBalanceBaseUnits and chainState as the row', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        const row = await readRow()
        expect(row.nativeBalance).toEqual(new Decimal(1_500_000))
        expect(row.chainData).toEqual(snapshot().chainState)
    })

    it('hands the chain-state slice the same variant it persists', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        const { chainData } = await readRow()
        expect(getAccountChainState(MAINNET_SCOPE, 'ADDR1')).toEqual(chainData)
        expect(fakeAccountsChain().adapter.toChainState).not.toHaveBeenCalled()
    })

    it('writes nothing more once the database is cleared between two of its writes', async () => {
        const db = testDb.current!
        const insert = db.insert.bind(db)
        let cleared: Promise<void> | undefined
        vi.spyOn(db, 'insert').mockImplementationOnce((...args) => {
            cleared = clearDatabase(db)
            return insert(...args)
        })

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow()
        await cleared

        expect(getAccountChainState(MAINNET_SCOPE, 'ADDR1')).toBeUndefined()
        expect(
            await getAccountHoldings({
                accountAddress: 'ADDR1',
                scope: MAINNET_SCOPE,
            }),
        ).toEqual([])
    })

    it.each([true, false])(
        'logs no address when a read fails after the database was cleared (first read: %s)',
        async isFirstRead => {
            if (!isFirstRead) {
                await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
            }
            const warn = vi.spyOn(logger, 'warn').mockImplementation(() => {})
            vi.mocked(
                fakeAccountsChain().adapter.fetchAccountState,
            ).mockImplementation(async () => {
                await clearDatabase(testDb.current!)
                throw new Error('offline')
            })

            await expect(
                fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
            ).rejects.toBeInstanceOf(DatabaseClearedError)
            await ensureAccountFetched('ADDR1', MAINNET_SCOPE)

            expect(warn).not.toHaveBeenCalled()
            warn.mockRestore()
        },
    )

    it('replaces the row when a later sync changes the account', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
        vi.mocked(
            fakeAccountsChain().adapter.fetchAccountState,
        ).mockResolvedValue(
            snapshot({
                nativeBalanceBaseUnits: new Decimal(3_000_000),
                chainState: {
                    family: 'algorand',
                    minBalance: new Decimal(200_000),
                    status: 'Offline',
                    totalAssetsOptedIn: 2,
                    totalCreatedAssets: 1,
                    totalAppsOptedIn: 1,
                },
            }),
        )

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        const row = await readRow()
        expect(row.nativeBalance).toEqual(new Decimal(3_000_000))
        expect(row.chainData).not.toHaveProperty('authAddress')
        expect(row.chainData).toMatchObject({ status: 'Offline' })
    })

    it('reports no change for a repeat sync, across the JSON round-trip', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        const second = await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(second.changed).toBe(false)
    })

    it('tells its subscribers of a stored change only, until they leave', async () => {
        const listener = vi.fn()
        const unsubscribe = subscribeToAccountChanges(listener)

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(listener).toHaveBeenCalledExactlyOnceWith('ADDR1', MAINNET_SCOPE)

        unsubscribe()
        vi.mocked(
            fakeAccountsChain().adapter.fetchAccountState,
        ).mockResolvedValue(
            snapshot({ nativeBalanceBaseUnits: new Decimal(1) }),
        )
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(listener).toHaveBeenCalledOnce()
    })

    it.each([
        ['answers', () => Promise.resolve(snapshot())],
        ['fails', () => Promise.reject(new Error('offline'))],
    ])(
        'saves nothing when a read, and the pull queued behind it, %s after the database was cleared',
        async (_outcome, settle) => {
            let answer = () => {}
            const gate = new Promise<void>(resolve => {
                answer = resolve
            })
            const { fetchAccountState } = fakeAccountsChain().adapter
            vi.mocked(fetchAccountState).mockImplementation(() =>
                gate.then(settle),
            )
            const reads = [
                fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
                fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, {
                    isUserRefresh: true,
                }),
            ]
            await vi.waitFor(() => expect(fetchAccountState).toHaveBeenCalled())

            await clearDatabase(testDb.current!)
            answer()
            await Promise.allSettled(reads)

            const query = {
                accountAddress: 'ADDR1',
                scope: MAINNET_SCOPE,
            }
            expect(await getAccountChainStateRow(query)).toBeUndefined()
            expect(await getAccountHoldings(query)).toEqual([])
            expect(getAccountChainState(MAINNET_SCOPE, 'ADDR1')).toBeUndefined()
        },
    )
})
