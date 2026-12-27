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

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { Decimal } from 'decimal.js'
import { QueryClient } from '@tanstack/react-query'
import { endDatabaseSessions } from '@perawallet/wallet-core-database'
import {
    ensureAccountFetched,
    syncAndEnrichNewAccount,
} from '../account-syncer'
import {
    fakeAccountsChain,
    MAINNET_SCOPE,
    registerFakeNativeAsset,
} from '../../__tests__/fakeAccountsChain'

const fetchAccountState = () =>
    vi.mocked(fakeAccountsChain().adapter.fetchAccountState)

const mockFetchAndPersistAssets = vi.fn(() => Promise.resolve())
const mockFetchAndPersistPrices = vi.fn(() => Promise.resolve())

vi.mock('@perawallet/wallet-core-assets', () => ({
    findNativeAsset: () => ({ assetId: '0' }),
    fetchAndPersistAssets: (...args: unknown[]) =>
        mockFetchAndPersistAssets(...args),
    fetchAndPersistPrices: (...args: unknown[]) =>
        mockFetchAndPersistPrices(...args),
}))

const mockRefreshAccountHoldings = vi.fn()
const mockGetAccountChainStateRow = vi.fn()
const mockGetAccountHoldings = vi.fn()

const { mockGetAddedTokenIdsByAccount } = vi.hoisted(() => ({
    mockGetAddedTokenIdsByAccount: vi.fn(
        async ({ accountAddresses }: { accountAddresses: string[] }) =>
            new Map(accountAddresses.map(address => [address, [] as string[]])),
    ),
}))

vi.mock('../../db', () => ({
    getAddedTokenIdsByAccount: (...args: unknown[]) =>
        mockGetAddedTokenIdsByAccount(...(args as [never])),
    insertAssetHolding: vi.fn(),
    upsertAccountChainState: vi.fn(),
    refreshAccountHoldings: (...args: unknown[]) =>
        mockRefreshAccountHoldings(...args),
    getAccountChainStateRow: (...args: unknown[]) =>
        mockGetAccountChainStateRow(...args),
    getAccountHoldings: (...args: unknown[]) => mockGetAccountHoldings(...args),
}))

const makeQueryClient = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries')
    return { queryClient, invalidateSpy }
}

describe('syncAndEnrichNewAccount', () => {
    beforeEach(() => {
        registerFakeNativeAsset()
        vi.clearAllMocks()
        mockRefreshAccountHoldings.mockResolvedValue(true)
        mockGetAccountChainStateRow.mockResolvedValue(undefined)
        fetchAccountState().mockResolvedValue({
            nativeBalanceBaseUnits: new Decimal(1_000_000),
            chainState: {
                family: 'algorand',
                minBalance: new Decimal(100_000),
                status: 'Offline',
                totalAssetsOptedIn: 1,
                totalCreatedAssets: 0,
                totalAppsOptedIn: 0,
            },
            holdings: [
                { assetId: '0', amount: new Decimal(1_000_000) },
                { assetId: '100', amount: new Decimal(5) },
            ],
            observedCursor: null,
        })
        mockGetAccountHoldings.mockResolvedValue([
            { assetId: '0', amount: new Decimal(1_000_000) },
            { assetId: '100', amount: new Decimal(5) },
        ])
    })

    it('fetches the account, then enriches held assets with metadata + prices, invalidating after each phase', async () => {
        const { queryClient, invalidateSpy } = makeQueryClient()

        await syncAndEnrichNewAccount('ADDR1', MAINNET_SCOPE, queryClient)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            {
                priorChainState: undefined,
                addedTokenIds: [],
                isPersisted: true,
            },
        )
        expect(mockFetchAndPersistAssets).toHaveBeenCalledWith(['0', '100'], {
            chainId: 'algorand',
            networkId: 'mainnet',
        })
        expect(mockFetchAndPersistPrices).toHaveBeenCalledWith(
            ['0', '100'],
            MAINNET_SCOPE,
        )
        // Once after the account fetch, once after enrichment.
        expect(invalidateSpy).toHaveBeenCalledTimes(2)
    })

    it('asks for no metadata of tokens it read just before the database was cleared', async () => {
        const { queryClient } = makeQueryClient()
        mockGetAccountHoldings.mockImplementation(async () => {
            await endDatabaseSessions()
            return [{ assetId: '100', amount: new Decimal(5) }]
        })

        await syncAndEnrichNewAccount('ADDR1', MAINNET_SCOPE, queryClient)

        expect(mockFetchAndPersistAssets).not.toHaveBeenCalled()
    })

    it('does not fetch an account whose row it missed because the database was cleared', async () => {
        mockGetAccountChainStateRow.mockImplementation(async () => {
            await endDatabaseSessions()
            return undefined
        })

        await ensureAccountFetched('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).not.toHaveBeenCalled()
    })

    it('skips enrichment when the account has no holdings', async () => {
        const { queryClient, invalidateSpy } = makeQueryClient()
        mockGetAccountHoldings.mockResolvedValue([])

        await syncAndEnrichNewAccount('ADDR1', MAINNET_SCOPE, queryClient)

        expect(mockFetchAndPersistAssets).not.toHaveBeenCalled()
        expect(mockFetchAndPersistPrices).not.toHaveBeenCalled()
        expect(invalidateSpy).toHaveBeenCalledTimes(1)
    })

    it('swallows fetch errors (never throws to the caller)', async () => {
        const { queryClient, invalidateSpy } = makeQueryClient()
        fetchAccountState().mockRejectedValue(new Error('algod down'))

        await expect(
            syncAndEnrichNewAccount('ADDR1', MAINNET_SCOPE, queryClient),
        ).resolves.toBeUndefined()

        expect(mockFetchAndPersistAssets).not.toHaveBeenCalled()
        expect(invalidateSpy).not.toHaveBeenCalled()
    })
})
