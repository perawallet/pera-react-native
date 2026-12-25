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

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
    QueryClient,
    QueryClientProvider,
    onlineManager,
} from '@tanstack/react-query'
import React from 'react'
import { Decimal } from 'decimal.js'
import { upsertAssetPrices } from '@perawallet/wallet-core-assets'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import {
    migrations,
    runMigrations,
    type Database,
} from '@perawallet/wallet-core-database'
import { createTestDatabase } from '@perawallet/wallet-core-database/test-utils'
import {
    useNativeUsdPriceQuery,
    useNativeUsdPriceUpdatedAtQuery,
} from '../useNativeUsdPriceQuery'

const NATIVE_ASSET_ID = '0'

const testDb = vi.hoisted(() => ({ current: undefined as unknown }))

vi.mock('@perawallet/wallet-core-database', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-database')
    >()),
    getDatabase: () => testDb.current,
}))

// No chain adapter is registered in this package's tests.
vi.mock('@perawallet/wallet-core-assets', async importOriginal => ({
    ...(await importOriginal<
        typeof import('@perawallet/wallet-core-assets')
    >()),
    nativeAssetFor: (chainId: string) => ({
        assetId: chainId === 'ethereum' ? 'native-eth' : '0',
    }),
}))

const MAINNET = { chainId: 'algorand', networkId: 'mainnet' } as const

describe('useNativeUsdPriceQuery', () => {
    let queryClient: QueryClient
    let db: Database
    let teardown: () => void

    const storePrice = (usdPrice: string, scope = MAINNET) =>
        upsertAssetPrices({
            db,
            prices: [
                { assetId: NATIVE_ASSET_ID, usdPrice: new Decimal(usdPrice) },
            ],
            scope,
        })

    beforeEach(async () => {
        const result = createTestDatabase()
        db = result.db
        teardown = result.teardown
        testDb.current = db
        await runMigrations(db, migrations)

        queryClient = new QueryClient({
            defaultOptions: {
                queries: {
                    retry: false,
                },
            },
        })
        vi.clearAllMocks()
    })

    afterEach(() => {
        // onlineManager is a global singleton — restore connectivity so an
        // offline test can't leak into the next one.
        onlineManager.setOnline(true)
        teardown()
    })

    const wrapper = ({ children }: { children: React.ReactNode }) =>
        React.createElement(
            QueryClientProvider,
            { client: queryClient },
            children,
        )

    it(`returns the price stored under ${toScopeKey(MAINNET)}`, async () => {
        await storePrice('0.15')

        const { result } = renderHook(() => useNativeUsdPriceQuery(MAINNET), {
            wrapper,
        })

        await waitFor(() => expect(result.current.isSuccess).toBe(true))

        expect(result.current.data).toEqual(new Decimal('0.15'))
    })

    it('reads the price of the scope chain native asset', async () => {
        const sepolia = { chainId: 'ethereum', networkId: 'sepolia' } as const
        await upsertAssetPrices({
            db,
            prices: [{ assetId: 'native-eth', usdPrice: new Decimal('2500') }],
            scope: sepolia,
        })

        const { result } = renderHook(() => useNativeUsdPriceQuery(sepolia), {
            wrapper,
        })

        await waitFor(() => expect(result.current.isSuccess).toBe(true))

        expect(result.current.data).toEqual(new Decimal('2500'))
    })

    it('does not fetch when disabled', () => {
        const { result } = renderHook(
            () => useNativeUsdPriceQuery(MAINNET, false),
            {
                wrapper,
            },
        )

        expect(result.current.fetchStatus).toBe('idle')
        expect(result.current.data).toBeUndefined()
    })

    it('serves the native price from SQLite while offline', async () => {
        // SQLite is the source of truth; a DB-backed price read must run and
        // resolve even when onlineManager reports offline, instead of pausing
        // its queryFn (TanStack's default networkMode: 'online' behaviour).
        onlineManager.setOnline(false)
        await storePrice('0.15')

        const { result } = renderHook(() => useNativeUsdPriceQuery(MAINNET), {
            wrapper,
        })

        await waitFor(() => expect(result.current.isSuccess).toBe(true))

        expect(result.current.data).toEqual(new Decimal('0.15'))
    })

    it('returns zero when only another scope has a price', async () => {
        await storePrice('0.15', {
            chainId: 'algorand',
            networkId: 'testnet',
        } as const)

        const { result } = renderHook(() => useNativeUsdPriceQuery(MAINNET), {
            wrapper,
        })

        await waitFor(() => expect(result.current.isSuccess).toBe(true))

        expect(result.current.data).toEqual(new Decimal(0))
    })

    it('reports when the stored price was synced, not when it was read', async () => {
        const syncedAt = Date.now() - 60_000
        vi.spyOn(Date, 'now').mockReturnValueOnce(syncedAt)
        await storePrice('0.15')

        const { result } = renderHook(
            () => useNativeUsdPriceUpdatedAtQuery(MAINNET),
            { wrapper },
        )

        expect(result.current.updatedAt).toBeUndefined()
        await waitFor(() => expect(result.current.updatedAt).toBe(syncedAt))
    })

    it('reports 0 without a stored price', async () => {
        const { result } = renderHook(
            () => useNativeUsdPriceUpdatedAtQuery(MAINNET),
            { wrapper },
        )

        await waitFor(() => expect(result.current.updatedAt).toBe(0))
    })
})
