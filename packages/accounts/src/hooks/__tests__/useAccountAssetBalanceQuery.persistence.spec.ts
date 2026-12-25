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

// @vitest-environment jsdom
import React from 'react'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Decimal } from 'decimal.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
    migrations,
    runMigrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    upsertAssetPrices,
    upsertAssets,
    PeraAssetType,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import { FAKE_NATIVE_ASSET } from '@perawallet/wallet-core-assets/testing'
import { registerFakeNativeAsset } from '../../__tests__/fakeAccountsChain'
import { testAccount } from '../../__tests__/accountFactory'

const mocks = vi.hoisted(() => ({
    db: undefined as unknown as Database,
    fetchAndPersistAccount: vi.fn(),
    rowsRead: [] as string[],
}))

vi.mock('@perawallet/wallet-core-database', async importActual => ({
    ...(await importActual<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => mocks.db,
}))

vi.mock('../../db', async importActual => {
    const actual = await importActual<typeof import('../../db')>()
    return {
        ...actual,
        getAccountHoldingsPage: async (
            params: Parameters<typeof actual.getAccountHoldingsPage>[0],
        ) => {
            const rows = await actual.getAccountHoldingsPage(params)
            mocks.rowsRead.push(...rows.map(row => row.assetId))
            return rows
        },
    }
})

vi.mock('../../sync/account-syncer', () => ({
    fetchAndPersistAccount: mocks.fetchAndPersistAccount,
}))

import {
    insertAssetHolding,
    refreshAccountHoldings,
    upsertAccountChainState,
} from '../../db'
import { useHiddenTokensStore } from '../../store/hiddenTokens'
import {
    useAccountAssetBalanceQuery,
    useAccountBalancesQuery,
} from '../useAccountBalancesQuery'

const scope = { chainId: 'algorand', networkId: 'mainnet' } as const
const NATIVE = FAKE_NATIVE_ASSET.assetId
const account = testAccount('local', 'ADDR1', { id: '1', name: 'Account 1' })
const HOLDING_COUNT = 300

const token = (
    assetId: string,
    verificationTier: 'verified' | 'suspicious' = 'verified',
): PeraAsset => ({
    assetId,
    decimals: 2,
    creator: { address: 'CREATOR' },
    totalSupply: new Decimal(1),
    peraMetadata: {
        isDeleted: false,
        verificationTier,
        isFavorited: false,
        isPriceAlertEnabled: false,
        type: PeraAssetType.standard_asset,
    },
})

const render = <T>(hook: () => T) => {
    const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    return renderHook(hook, {
        wrapper: ({ children }: { children: React.ReactNode }) =>
            React.createElement(QueryClientProvider, { client }, children),
    }).result
}

const readOne = async (assetId: string) => {
    const result = render(() =>
        useAccountAssetBalanceQuery(account, assetId, scope),
    )
    await waitFor(() => expect(result.current.isFetched).toBe(true))
    return result.current.data
}

const pickFromAll = async (assetId: string) => {
    const result = render(() => useAccountBalancesQuery([account], scope, true))
    await waitFor(() => expect(result.current.isFetched).toBe(true))
    return (
        result.current.accountBalances
            .get('ADDR1')
            ?.assetBalances.find(balance => balance.assetId === assetId) ?? null
    )
}

describe('useAccountAssetBalanceQuery over a migrated database', () => {
    let teardown: () => void

    beforeEach(async () => {
        const result = createTestDatabase()
        mocks.db = result.db
        teardown = result.teardown
        mocks.rowsRead = []
        mocks.fetchAndPersistAccount.mockReset()
        await runMigrations(mocks.db, migrations)
        registerFakeNativeAsset()
        useHiddenTokensStore.getState().resetState()
    })

    afterEach(() => {
        teardown()
    })

    describe('with a wallet of many holdings', () => {
        beforeEach(async () => {
            await upsertAccountChainState({
                accountAddress: 'ADDR1',
                scope,
                nativeBalance: new Decimal(3_000_000),
                chainData: { family: 'evm', nonce: { latest: 0, pending: 0 } },
            })
            const ids = Array.from({ length: HOLDING_COUNT - 1 }, (_, i) =>
                String(i + 1),
            )
            await refreshAccountHoldings({
                accountAddress: 'ADDR1',
                scope,
                holdings: [
                    { assetId: NATIVE, amount: new Decimal(3_000_000) },
                    ...ids.map(assetId => ({
                        assetId,
                        amount: new Decimal(assetId),
                    })),
                ],
            })
            useHiddenTokensStore.getState().setTokenHidden({
                address: 'ADDR1',
                scope,
                assetId: '4',
                isHidden: true,
            })
            // Asset 1 keeps no metadata and asset 2 no price.
            await upsertAssets({
                items: ids
                    .slice(1)
                    .map(id =>
                        token(id, id === '3' ? 'suspicious' : 'verified'),
                    ),
                scope,
            })
            await upsertAssetPrices({
                prices: [NATIVE, ...ids.filter(id => id !== '2')].map(
                    assetId => ({ assetId, usdPrice: new Decimal('0.25') }),
                ),
                scope,
            })
        })

        it.each([
            ['the native coin', NATIVE],
            ['an asset with no metadata yet', '1'],
            ['an unpriced asset', '2'],
            ['a suspicious asset', '3'],
            ['a hidden asset', '4'],
            ['a priced asset', '200'],
            ['an asset that is not held', '999999'],
        ])('reads %s exactly as the full list has it', async (_label, id) => {
            const expected = await pickFromAll(id)
            expect(expected === null).toBe(id === '999999')

            expect(await readOne(id)).toEqual(expected)
        })

        it('reads two rows of the 300 for one asset, and one for the native coin', async () => {
            await pickFromAll('200')
            expect(mocks.rowsRead).toHaveLength(HOLDING_COUNT)

            mocks.rowsRead = []
            expect((await readOne('200'))?.nativeValue).toEqual(new Decimal(2))
            expect([...mocks.rowsRead].sort()).toEqual([NATIVE, '200'].sort())

            mocks.rowsRead = []
            await readOne(NATIVE)
            expect(mocks.rowsRead).toEqual([NATIVE])
        })
    })

    it('shows the zero placeholder left by a failed first read, and nothing for a token', async () => {
        mocks.fetchAndPersistAccount.mockImplementation(async () => {
            await insertAssetHolding({
                accountAddress: 'ADDR1',
                assetId: NATIVE,
                scope,
            })
            throw new Error('node down')
        })

        const native = await readOne(NATIVE)

        expect(native?.amount).toEqual(new Decimal(0))
        expect(native).toEqual(await pickFromAll(NATIVE))
        expect(await readOne('200')).toBeNull()
    })
})
