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
import type { Database } from '@perawallet/wallet-core-database'
import type { UnrefreshedHoldings } from '../../chain-adapter'

const MAINNET_SCOPE = {
    chainId: 'algorand',
    networkId: 'mainnet',
} as const

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    getChainDescriptor: () => ({ protocol: { requiresAssetOptIn: false } }),
    useNetworkStore: {
        getState: () => ({ network: 'mainnet' }),
        subscribe: () => () => {},
    },
}))

// Mocked so the resetModules loop below doesn't re-evaluate the real assets
// package graph on every test — under full-suite parallel load that import
// alone can blow the test timeout.
vi.mock('@perawallet/wallet-core-assets', () => ({
    findNativeAsset: () => ({ assetId: '0' }),
    fetchAndPersistAssets: vi.fn().mockResolvedValue(undefined),
    fetchAndPersistPrices: vi.fn().mockResolvedValue(undefined),
}))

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
    refreshAccountHoldings: vi.fn().mockResolvedValue(true),
    getAccountChainStateRow: vi.fn().mockResolvedValue(undefined),
    getAccountHoldings: vi.fn().mockResolvedValue([]),
}))

describe('fetchAndPersistAccount', () => {
    let fetchAndPersistAccount: typeof import('../account-syncer').fetchAndPersistAccount
    let useAccountsStore: typeof import('../../store').useAccountsStore
    let useAccountChainStateStore: typeof import('../../store/accountChainState').useAccountChainStateStore

    beforeEach(async () => {
        vi.resetModules()
        // resetModules drops the registries too, so the fresh graph needs its
        // own fake chain.
        const { Decimal } = await import('decimal.js')
        ;(
            await import('../../__tests__/fakeAccountsChain')
        ).registerFakeAccountsChain({
            fetchAccountState: async () => ({
                nativeBalanceBaseUnits: new Decimal(0),
                chainState: {
                    family: 'algorand',
                    authAddress: 'S',
                    minBalance: new Decimal(0),
                    status: 'Offline',
                    totalAssetsOptedIn: 0,
                    totalCreatedAssets: 0,
                    totalAppsOptedIn: 0,
                },
                holdings: [],
                observedCursor: null,
            }),
        })
        fetchAndPersistAccount = (await import('../account-syncer'))
            .fetchAndPersistAccount
        useAccountsStore = (await import('../../store')).useAccountsStore
        useAccountChainStateStore = (
            await import('../../store/accountChainState')
        ).useAccountChainStateStore
        useAccountsStore.getState().resetState()
        useAccountsStore.getState().setAccounts([
            {
                id: 'A',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'A' } },
            },
        ])
    })

    it('records the chain authAddr as the account authority', async () => {
        await fetchAndPersistAccount('A', MAINNET_SCOPE)

        // Imported after resetModules, so it reads this graph's slice.
        const { authorityOf } = await import('../../credentials/accessors')
        const account = useAccountsStore
            .getState()
            .accounts.find(a => a.id === 'A')
        expect(authorityOf(account!, MAINNET_SCOPE)).toBe('S')
    })

    it('writes the chain-state slice and keeps its reference on an unchanged sync', async () => {
        const mainnetKey = 'algorand/mainnet' as never
        await fetchAndPersistAccount('A', MAINNET_SCOPE)
        const first = useAccountChainStateStore.getState().states[mainnetKey]?.A

        await fetchAndPersistAccount('A', MAINNET_SCOPE)
        const second =
            useAccountChainStateStore.getState().states[mainnetKey]?.A

        expect(first).toMatchObject({ authAddress: 'S' })
        expect(second).toBe(first)
    })

    describe('a read that leaves holdings unrefreshed', () => {
        const missedTokens = {
            includes: (assetId: string) => assetId.startsWith('token/'),
            error: new Error('upstream_unavailable'),
        }
        const unrefreshed: UnrefreshedHoldings = {
            ...missedTokens,
            fungibles: missedTokens,
        }

        const unrefreshedByFailure = unrefreshed

        const registerReads = async (
            reads: { unrefreshedHoldings?: UnrefreshedHoldings }[],
        ) => {
            const { Decimal } = await import('decimal.js')
            const queue = [...reads]
            ;(
                await import('../../__tests__/fakeAccountsChain')
            ).registerFakeAccountsChain({
                fetchAccountState: async () => ({
                    nativeBalanceBaseUnits: new Decimal(0),
                    chainState: {
                        family: 'algorand',
                        authAddress: 'S',
                        minBalance: new Decimal(0),
                        status: 'Offline',
                        totalAssetsOptedIn: 0,
                        totalCreatedAssets: 0,
                        totalAppsOptedIn: 0,
                    },
                    holdings: [],
                    observedCursor: null,
                    ...queue.shift(),
                }),
            })
        }

        it('keeps the rows it covers and flags the account until a clean read', async () => {
            await registerReads([{ unrefreshedHoldings: unrefreshed }, {}])
            const { refreshAccountHoldings } = await import('../../db')
            const { useHoldingsRefreshStore } =
                await import('../../store/holdingsRefresh')
            const mainnetKey = 'algorand/mainnet' as never

            await fetchAndPersistAccount('A', MAINNET_SCOPE)

            const { retain } = vi.mocked(refreshAccountHoldings).mock
                .lastCall![0]
            expect(retain?.('token/1')).toBe(true)
            expect(retain?.('100')).toBe(false)
            expect(
                useHoldingsRefreshStore.getState().failed[mainnetKey]?.A,
            ).toBe(true)

            await fetchAndPersistAccount('A', MAINNET_SCOPE)

            expect(
                vi.mocked(refreshAccountHoldings).mock.lastCall![0].retain,
            ).toBeUndefined()
            expect(
                useHoldingsRefreshStore.getState().failed[mainnetKey]?.A,
            ).toBeUndefined()
        })

        it('flags only the gallery when the NFT read failed', async () => {
            const missedNfts = {
                includes: (assetId: string) => assetId.startsWith('nft/'),
                error: new Error('nft upstream down'),
            }
            await registerReads([
                {
                    unrefreshedHoldings: {
                        ...missedNfts,
                        collectibles: missedNfts,
                    },
                },
            ])
            const { useHoldingsRefreshStore } =
                await import('../../store/holdingsRefresh')
            const mainnetKey = 'algorand/mainnet' as never

            await fetchAndPersistAccount('A', MAINNET_SCOPE)

            const state = useHoldingsRefreshStore.getState()
            expect(state.collectiblesFailed[mainnetKey]?.A).toBe(true)
            expect(state.failed[mainnetKey]?.A).toBeUndefined()
        })

        it('keeps a row outside both parts without flagging the account', async () => {
            await registerReads([
                {
                    unrefreshedHoldings: {
                        includes: (assetId: string) => assetId === 'broken',
                        error: new Error('balanceOf unreadable: broken'),
                    },
                },
            ])
            const { refreshAccountHoldings } = await import('../../db')
            const { useHoldingsRefreshStore } =
                await import('../../store/holdingsRefresh')
            vi.mocked(refreshAccountHoldings).mockImplementationOnce(
                async ({ retain }) => {
                    expect(retain?.('broken')).toBe(true)
                    return false
                },
            )

            await fetchAndPersistAccount('A', MAINNET_SCOPE)

            const state = useHoldingsRefreshStore.getState()
            expect(
                vi.mocked(refreshAccountHoldings).mock.calls.length,
            ).toBeGreaterThan(0)
            expect(state.failed['algorand/mainnet' as never]?.A).toBeUndefined()
            expect(
                state.collectiblesFailed['algorand/mainnet' as never]?.A,
            ).toBeUndefined()
        })

        describe('because the backend does not serve the scope', () => {
            const notServed = async (): Promise<UnrefreshedHoldings> => {
                const { PeraServiceUnavailableError } =
                    await import('@perawallet/wallet-core-shared')
                const part = {
                    includes: (assetId: string) => assetId.startsWith('token/'),
                    error: new PeraServiceUnavailableError(
                        MAINNET_SCOPE,
                        'assets',
                    ),
                }
                return { ...part, fungibles: part }
            }

            it('flags nothing while no stored row is kept, as the read vouches for what is shown', async () => {
                await registerReads([
                    { unrefreshedHoldings: await notServed() },
                ])
                const { useHoldingsRefreshStore } =
                    await import('../../store/holdingsRefresh')

                await fetchAndPersistAccount('A', MAINNET_SCOPE)

                expect(
                    useHoldingsRefreshStore.getState().failed[
                        'algorand/mainnet' as never
                    ]?.A,
                ).toBeUndefined()
            })

            it('logs a kept row at debug, not warn, while a genuine failure still warns', async () => {
                const { logger } =
                    await import('@perawallet/wallet-core-shared')
                const { refreshAccountHoldings } = await import('../../db')
                const warn = vi.spyOn(logger, 'warn')
                const debug = vi.spyOn(logger, 'debug')
                const retainOnce = () =>
                    vi
                        .mocked(refreshAccountHoldings)
                        .mockImplementationOnce(async ({ retain }) => {
                            retain?.('token/1')
                            return false
                        })
                await registerReads([
                    { unrefreshedHoldings: await notServed() },
                    { unrefreshedHoldings: unrefreshedByFailure },
                ])

                retainOnce()
                await fetchAndPersistAccount('A', MAINNET_SCOPE)
                expect(debug).toHaveBeenCalledWith(
                    'Account holdings partly unrefreshed',
                    expect.anything(),
                )
                expect(warn).not.toHaveBeenCalledWith(
                    'Account holdings partly unrefreshed',
                    expect.anything(),
                )

                await fetchAndPersistAccount('A', MAINNET_SCOPE)
                expect(warn).toHaveBeenCalledWith(
                    'Account holdings partly unrefreshed',
                    expect.anything(),
                )
            })

            it('flags the account once a stored row is kept', async () => {
                await registerReads([
                    { unrefreshedHoldings: await notServed() },
                ])
                const { refreshAccountHoldings } = await import('../../db')
                const { useHoldingsRefreshStore } =
                    await import('../../store/holdingsRefresh')
                vi.mocked(refreshAccountHoldings).mockImplementationOnce(
                    async ({ retain }) => {
                        retain?.('token/1')
                        return false
                    },
                )

                await fetchAndPersistAccount('A', MAINNET_SCOPE)

                expect(
                    useHoldingsRefreshStore.getState().failed[
                        'algorand/mainnet' as never
                    ]?.A,
                ).toBe(true)
            })
        })
    })
})

describe('a recorded chain-state row', () => {
    let db: Database
    let teardown: () => void
    let ensureAccountFetched: typeof import('../account-syncer').ensureAccountFetched
    let repository: typeof import('../../db')
    const fetchAccountState = vi.fn()

    // The specs above mock the repository; this one reads and writes it.
    beforeEach(async () => {
        vi.resetModules()
        vi.doUnmock('../../db')
        const database = await import('@perawallet/wallet-core-database')
        const testDatabase = (
            await import('@perawallet/wallet-core-database/test-utils')
        ).createTestDatabase()
        db = testDatabase.db
        teardown = testDatabase.teardown
        await database.runMigrations(db, database.migrations)
        vi.doMock('@perawallet/wallet-core-database', () => ({
            ...database,
            getDatabase: () => db,
        }))
        ;(
            await import('../../__tests__/fakeAccountsChain')
        ).registerFakeAccountsChain({ fetchAccountState })
        const { Decimal } = await import('decimal.js')
        fetchAccountState.mockReset().mockResolvedValue({
            nativeBalanceBaseUnits: new Decimal(5),
            chainState: {
                family: 'evm',
                nonce: { latest: 0, pending: 0 },
            },
            holdings: [],
            observedCursor: null,
        })
        repository = await import('../../db')
        ensureAccountFetched = (await import('../account-syncer'))
            .ensureAccountFetched
        await repository.insertRecordedChainStates({
            states: [
                {
                    accountAddress: 'A',
                    scope: MAINNET_SCOPE,
                    chainData: {
                        family: 'evm',
                        nonce: { latest: 9, pending: 9 },
                    },
                },
            ],
            shouldReplaceRecorded: true,
        })
    })

    afterEach(() => {
        teardown()
        vi.doUnmock('@perawallet/wallet-core-database')
    })

    it('does not count as fetched, and is not handed to the read as prior', async () => {
        await ensureAccountFetched('A', MAINNET_SCOPE)

        expect(fetchAccountState).toHaveBeenCalledWith(
            'A',
            MAINNET_SCOPE,
            expect.objectContaining({ priorChainState: undefined }),
        )
        expect(
            await repository.getAccountChainStateRow({
                accountAddress: 'A',
                scope: MAINNET_SCOPE,
            }),
        ).toMatchObject({ accountAddress: 'A' })
    })
})
