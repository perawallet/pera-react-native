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
import { Decimal } from 'decimal.js'
import { findNativeAsset } from '@perawallet/wallet-core-assets'
import {
    fetchAndPersistAccount,
    ensureAccountFetched,
    settleAccountFetches,
} from '../account-syncer'
import type { AccountStateSnapshot } from '../../chain-adapter'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    getAccountChainState,
    useAccountsStore,
    useHoldingsRefreshStore,
} from '../../store'
import { cleanupRemovedAccountData } from '../../cleanup'
import { testAccount } from '../../__tests__/accountFactory'
import {
    fakeAccountsChain,
    MAINNET_SCOPE,
    registerFakeNativeAsset,
} from '../../__tests__/fakeAccountsChain'

vi.mock('@perawallet/wallet-core-assets', () => ({
    findNativeAsset: vi.fn(() => ({ assetId: '0' })),
    fetchAndPersistAssets: vi.fn().mockResolvedValue(undefined),
    fetchAndPersistPrices: vi.fn().mockResolvedValue(undefined),
}))

const mockUpsertAccountChainState = vi.fn()
const mockRefreshAccountHoldings = vi.fn()
const mockGetAccountChainStateRow = vi.fn()
const mockInsertAssetHolding = vi.fn()

const { mockGetAddedTokenIdsByAccount } = vi.hoisted(() => ({
    mockGetAddedTokenIdsByAccount: vi.fn(
        async ({ accountAddresses }: { accountAddresses: string[] }) =>
            new Map(accountAddresses.map(address => [address, [] as string[]])),
    ),
}))

vi.mock('../../cleanup', () => ({
    cleanupRemovedAccountData: vi.fn().mockResolvedValue(undefined),
}))

vi.mock('../../db', () => ({
    getAddedTokenIdsByAccount: (...args: unknown[]) =>
        mockGetAddedTokenIdsByAccount(...(args as [never])),
    insertAssetHolding: (...args: unknown[]) => mockInsertAssetHolding(...args),
    upsertAccountChainState: (...args: unknown[]) =>
        mockUpsertAccountChainState(...args),
    refreshAccountHoldings: (...args: unknown[]) =>
        mockRefreshAccountHoldings(...args),
    getAccountChainStateRow: (...args: unknown[]) =>
        mockGetAccountChainStateRow(...args),
    getAccountHoldings: vi.fn().mockResolvedValue([]),
}))

const snapshot = (
    overrides: Partial<AccountStateSnapshot> = {},
): AccountStateSnapshot => ({
    nativeBalanceBaseUnits: new Decimal(1_500_000),
    chainState: {
        family: 'algorand',
        authAddress: 'REKEY_ADDR',
        minBalance: new Decimal(100_000),
        status: 'Online',
        totalAssetsOptedIn: 2,
        totalCreatedAssets: 1,
        totalAppsOptedIn: 0,
    },
    holdings: [
        { assetId: '0', amount: new Decimal(1_500_000) },
        {
            assetId: '10',
            amount: new Decimal(500),
            native: { family: 'algorand', isFrozen: true },
        },
    ],
    observedCursor: 1234,
    ...overrides,
})

const fetchAccountState = () =>
    vi.mocked(fakeAccountsChain().adapter.fetchAccountState)

describe('fetchAndPersistAccount', () => {
    beforeEach(() => {
        registerFakeNativeAsset()
        vi.clearAllMocks()
        mockUpsertAccountChainState.mockResolvedValue(undefined)
        mockRefreshAccountHoldings.mockResolvedValue(true)
        mockGetAccountChainStateRow.mockResolvedValue(undefined)
        mockInsertAssetHolding.mockResolvedValue(undefined)
        useHoldingsRefreshStore.getState().resetState()
        fetchAccountState().mockResolvedValue(snapshot())
    })

    it('seeds nothing when the first read succeeds, so a funded account never flashes zero', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(mockInsertAssetHolding).not.toHaveBeenCalled()
    })

    it("seeds the scope's native holding at zero and flags the read when the first read fails", async () => {
        fetchAccountState().mockRejectedValue(new Error('429'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('429')

        expect(mockInsertAssetHolding).toHaveBeenCalledWith({
            accountAddress: 'ADDR1',
            assetId: '0',
            scope: MAINNET_SCOPE,
        })
        const refresh = useHoldingsRefreshStore.getState()
        expect(refresh.failed['algorand/mainnet']?.ADDR1).toBe(true)
        expect(refresh.collectiblesFailed['algorand/mainnet']?.ADDR1).toBe(true)
        expect(refresh.firstReadFailed['algorand/mainnet']?.ADDR1).toBe(true)
    })

    it('takes the seeded zero for a placeholder until a read has stored its holdings', async () => {
        const isPlaceholder = () =>
            useHoldingsRefreshStore.getState().firstReadFailed[
                'algorand/mainnet'
            ]?.ADDR1 === true
        const read = () =>
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE).catch(() => {})
        fetchAccountState().mockRejectedValueOnce(new Error('429'))
        await read()

        mockRefreshAccountHoldings.mockRejectedValueOnce(new Error('db locked'))
        await read()
        expect(isPlaceholder()).toBe(true)

        await read()
        expect(isPlaceholder()).toBe(false)
    })

    it('keeps a stored balance as real when a later read fails', async () => {
        mockGetAccountChainStateRow.mockResolvedValue({
            nativeBalance: new Decimal(0),
            chainData: snapshot().chainState,
        })
        fetchAccountState().mockRejectedValue(new Error('429'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('429')

        expect(
            useHoldingsRefreshStore.getState().firstReadFailed[
                'algorand/mainnet'
            ]?.ADDR1,
        ).toBeUndefined()
    })

    it('still rejects with the read error when the seed itself fails', async () => {
        fetchAccountState().mockRejectedValue(new Error('429'))
        mockInsertAssetHolding.mockRejectedValue(new Error('db locked'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('429')
    })

    it('seeds nothing for a chain without an assets adapter', async () => {
        vi.mocked(findNativeAsset).mockReturnValueOnce(undefined)
        fetchAccountState().mockRejectedValue(new Error('429'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('429')

        expect(mockInsertAssetHolding).not.toHaveBeenCalled()
    })

    it("persists the chain's account state as the chain-state row and holdings", async () => {
        const result = await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            {
                priorChainState: undefined,
                addedTokenIds: [],
                isPersisted: true,
            },
        )
        expect(mockUpsertAccountChainState).toHaveBeenCalledWith({
            accountAddress: 'ADDR1',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            nativeBalance: new Decimal(1_500_000),
            chainData: snapshot().chainState,
        })
        expect(mockRefreshAccountHoldings).toHaveBeenCalledWith({
            accountAddress: 'ADDR1',
            scope: { chainId: 'algorand', networkId: 'mainnet' },
            holdings: snapshot().holdings,
        })
        expect(getAccountChainState(MAINNET_SCOPE, 'ADDR1')).toEqual(
            snapshot().chainState,
        )
        // First sync of an account with no prior row → changed.
        expect(result).toEqual({
            changed: true,
            holdingsChanged: true,
            observedCursor: 1234,
        })
    })

    it("hands the chain the account's added tokens with the read", async () => {
        mockGetAddedTokenIdsByAccount.mockResolvedValueOnce(
            new Map([['ADDR1', ['0xTOKEN']]]),
        )

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            expect.objectContaining({ addedTokenIds: ['0xTOKEN'] }),
        )
    })

    it('skips the added-token read on a chain that adds by opt-in', async () => {
        getProvider().chains.reset()
        registerFakeNativeAsset(6, { requiresAssetOptIn: true })

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(mockGetAddedTokenIdsByAccount).not.toHaveBeenCalled()
        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            expect.objectContaining({ addedTokenIds: [] }),
        )
    })

    it('reads the added tokens of a chain with no registered descriptor', async () => {
        getProvider().chains.reset()

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(mockGetAddedTokenIdsByAccount).toHaveBeenCalled()
        expect(fetchAccountState()).toHaveBeenCalled()
    })

    it('still syncs, with no added tokens, when they cannot be read', async () => {
        mockGetAddedTokenIdsByAccount.mockRejectedValueOnce(
            new Error('disk I/O error'),
        )

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            expect.objectContaining({ addedTokenIds: [] }),
        )
        expect(mockRefreshAccountHoldings).toHaveBeenCalled()
    })

    it("hands the chain the prior row's chain state", async () => {
        const priorChainState = {
            family: 'algorand' as const,
            minBalance: new Decimal(0),
            status: 'Offline' as const,
            totalAssetsOptedIn: 1500,
            totalCreatedAssets: 3,
            totalAppsOptedIn: 2,
        }
        mockGetAccountChainStateRow.mockResolvedValue({
            accountAddress: 'ADDR1',
            nativeBalance: new Decimal(0),
            chainData: priorChainState,
        })

        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            { priorChainState, addedTokenIds: [], isPersisted: true },
        )
    })

    it('tells the chain when the user asked for the read', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, {
            isUserRefresh: true,
        })

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            expect.objectContaining({ isUserRefresh: true }),
        )
    })

    describe('applying results that land together', () => {
        const heldUpserts = () => {
            const releases: (() => void)[] = []
            mockUpsertAccountChainState.mockImplementation(
                () =>
                    new Promise<void>(resolve => {
                        releases.push(resolve)
                    }),
            )
            return releases
        }
        const appliedAddresses = () =>
            mockUpsertAccountChainState.mock.calls.map(
                ([{ accountAddress }]) => accountAddress as string,
            )
        const settle = () => new Promise(resolve => setTimeout(resolve, 0))

        it('starts every read at once but applies only two results at a time', async () => {
            const releases = heldUpserts()
            const addresses = ['A', 'B', 'C', 'D', 'E', 'F']

            const all = addresses.map(address =>
                fetchAndPersistAccount(address, MAINNET_SCOPE),
            )
            await settle()

            expect(fetchAccountState()).toHaveBeenCalledTimes(6)
            expect(appliedAddresses()).toEqual(['A', 'B'])

            releases[0]!()
            await settle()

            expect(appliedAddresses()).toEqual(['A', 'B', 'C'])

            mockUpsertAccountChainState.mockResolvedValue(undefined)
            releases.forEach(release => release())
            await Promise.all(all)
            expect(appliedAddresses()).toEqual(addresses)
        })

        it('applies a pull to refresh ahead of the routine results already waiting', async () => {
            const releases = heldUpserts()
            const routine = ['A', 'B', 'C', 'D'].map(address =>
                fetchAndPersistAccount(address, MAINNET_SCOPE),
            )
            await settle()
            const pulled = fetchAndPersistAccount('E', MAINNET_SCOPE, {
                isUserRefresh: true,
            })
            await settle()

            releases[0]!()
            await settle()

            expect(appliedAddresses()).toEqual(['A', 'B', 'E'])

            mockUpsertAccountChainState.mockResolvedValue(undefined)
            releases.forEach(release => release())
            await Promise.all([...routine, pulled])
        })

        it('moves the routine result a pull waits behind to the front of the queue', async () => {
            const releases = heldUpserts()
            const routine = ['A', 'B', 'C', 'D'].map(address =>
                fetchAndPersistAccount(address, MAINNET_SCOPE),
            )
            await settle()
            const pulled = fetchAndPersistAccount('D', MAINNET_SCOPE, {
                isUserRefresh: true,
            })

            releases[0]!()
            await settle()

            expect(appliedAddresses()).toEqual(['A', 'B', 'D'])

            mockUpsertAccountChainState.mockResolvedValue(undefined)
            releases.forEach(release => release())
            await Promise.all([...routine, pulled])
        })

        it('applies a read someone is waiting on ahead of the routine results already waiting', async () => {
            const releases = heldUpserts()
            const routine = ['A', 'B', 'C', 'D'].map(address =>
                fetchAndPersistAccount(address, MAINNET_SCOPE),
            )
            await settle()
            const onDemand = fetchAndPersistAccount('E', MAINNET_SCOPE, {
                isPriority: true,
            })
            await settle()

            releases[0]!()
            await settle()

            expect(appliedAddresses()).toEqual(['A', 'B', 'E'])
            expect(fetchAccountState()).not.toHaveBeenLastCalledWith(
                'E',
                MAINNET_SCOPE,
                expect.objectContaining({ isUserRefresh: true }),
            )

            mockUpsertAccountChainState.mockResolvedValue(undefined)
            releases.forEach(release => release())
            await Promise.all([...routine, onDemand])
        })

        it('moves a routine read forward when someone starts waiting on it', async () => {
            const releases = heldUpserts()
            const routine = ['A', 'B', 'C', 'D'].map(address =>
                fetchAndPersistAccount(address, MAINNET_SCOPE),
            )
            await settle()
            const joined = fetchAndPersistAccount('D', MAINNET_SCOPE, {
                isPriority: true,
            })

            releases[0]!()
            await settle()

            expect(joined).toBe(routine[3])
            expect(appliedAddresses()).toEqual(['A', 'B', 'D'])

            mockUpsertAccountChainState.mockResolvedValue(undefined)
            releases.forEach(release => release())
            await Promise.all(routine)
        })

        it('frees its place when applying a result fails', async () => {
            mockUpsertAccountChainState.mockRejectedValueOnce(
                new Error('db locked'),
            )

            const results = await Promise.allSettled(
                ['A', 'B', 'C'].map(address =>
                    fetchAndPersistAccount(address, MAINNET_SCOPE),
                ),
            )

            expect(results.map(result => result.status)).toEqual([
                'rejected',
                'fulfilled',
                'fulfilled',
            ])
        })
    })

    it('queues one forced read after a routine read of the same account', async () => {
        const routineRead = Promise.withResolvers<AccountStateSnapshot>()
        const fetch = fetchAccountState().mockReturnValueOnce(
            routineRead.promise,
        )
        const routine = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
        await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1))

        const refresh = { isUserRefresh: true }
        const forced = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, refresh)
        expect(forced).not.toBe(routine)
        expect(fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, refresh)).toBe(
            forced,
        )
        expect(fetch).toHaveBeenCalledTimes(1)

        routineRead.resolve(snapshot({ observedCursor: 1111 }))
        await expect(routine).resolves.toMatchObject({ observedCursor: 1111 })
        await expect(forced).resolves.toMatchObject({ observedCursor: 1234 })
        expect(fetch).toHaveBeenCalledTimes(2)
        expect(fetch).toHaveBeenLastCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            expect.objectContaining(refresh),
        )
    })

    it('runs a queued forced read even if the earlier routine read fails', async () => {
        const fetch = fetchAccountState().mockRejectedValueOnce(
            new Error('429'),
        )
        const routine = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
        const forced = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, {
            isUserRefresh: true,
        })

        await expect(routine).rejects.toThrow('429')
        await expect(forced).resolves.toMatchObject({ observedCursor: 1234 })
        expect(fetch).toHaveBeenCalledTimes(2)
    })

    it('propagates a failed chain read without persisting anything', async () => {
        fetchAccountState().mockRejectedValue(new Error('429'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('429')

        expect(mockUpsertAccountChainState).not.toHaveBeenCalled()
        expect(mockRefreshAccountHoldings).not.toHaveBeenCalled()
    })

    it('rejects when the chain-state write fails and refreshes no holdings', async () => {
        mockUpsertAccountChainState.mockRejectedValue(new Error('db locked'))

        await expect(
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ).rejects.toThrow('db locked')

        expect(mockRefreshAccountHoldings).not.toHaveBeenCalled()
    })

    describe('when the account is removed during the read', () => {
        const hasHydrated = vi.spyOn(useAccountsStore.persist, 'hasHydrated')
        let endRead: { land: () => void; fail: () => void }

        const startReadAndRemove = () => {
            useAccountsStore.setState({
                accounts: [testAccount('watch', 'ADDR1')],
            })
            const read = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
            // Only the store changes, as when another extension page removes it.
            useAccountsStore.setState({ accounts: [] })
            return read
        }

        beforeEach(() => {
            hasHydrated.mockReturnValue(true)
            fetchAccountState().mockReturnValue(
                new Promise((resolve, reject) => {
                    endRead = {
                        land: () => resolve(snapshot()),
                        fail: () => reject(new Error('algod down')),
                    }
                }),
            )
        })

        afterEach(() => useAccountsStore.getState().resetState())

        it('deletes the rows the read saved', async () => {
            const read = startReadAndRemove()
            endRead.land()
            await read

            expect(cleanupRemovedAccountData).toHaveBeenCalledExactlyOnceWith({
                accountAddress: 'ADDR1',
            })
            expect(
                vi.mocked(cleanupRemovedAccountData).mock
                    .invocationCallOrder[0],
            ).toBeGreaterThan(
                mockRefreshAccountHoldings.mock.invocationCallOrder[0],
            )
        })

        it('deletes the zero balance a failed first read left', async () => {
            const read = startReadAndRemove()
            endRead.fail()
            await expect(read).rejects.toThrow('algod down')

            expect(mockInsertAssetHolding).toHaveBeenCalled()
            expect(cleanupRemovedAccountData).toHaveBeenCalledOnce()
        })

        it('deletes the rows of a forced read that was still queued at the removal', async () => {
            useAccountsStore.setState({
                accounts: [testAccount('watch', 'ADDR1')],
            })
            const routine = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
            const forced = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE, {
                isUserRefresh: true,
            })
            useAccountsStore.setState({ accounts: [] })
            endRead.land()
            await routine
            vi.mocked(cleanupRemovedAccountData).mockClear()
            await forced

            expect(cleanupRemovedAccountData).toHaveBeenCalledOnce()
        })

        it('still resolves when deleting the rows fails', async () => {
            vi.mocked(cleanupRemovedAccountData).mockRejectedValueOnce(
                new Error('db locked'),
            )
            const read = startReadAndRemove()
            endRead.land()

            await expect(read).resolves.toMatchObject({ observedCursor: 1234 })
        })

        it('keeps the rows when the account was added back before the read ended', async () => {
            const read = startReadAndRemove()
            useAccountsStore.setState({
                accounts: [testAccount('watch', 'ADDR1')],
            })
            endRead.land()
            await read

            expect(cleanupRemovedAccountData).not.toHaveBeenCalled()
        })

        it('keeps the rows when the stored accounts could not be read', async () => {
            hasHydrated.mockReturnValue(false)
            const read = startReadAndRemove()
            endRead.land()
            await read

            expect(cleanupRemovedAccountData).not.toHaveBeenCalled()
        })
    })

    it('keeps the rows of an import candidate, which no account holds yet', async () => {
        await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        expect(cleanupRemovedAccountData).not.toHaveBeenCalled()
    })

    describe('with a prior row', () => {
        const priorRow = (
            overrides: Partial<{
                nativeBalance: Decimal
                chainData: AccountStateSnapshot['chainState']
            }> = {},
        ) => ({
            accountAddress: 'ADDR1',
            nativeBalance: snapshot().nativeBalanceBaseUnits,
            chainData: snapshot().chainState,
            ...overrides,
        })

        it('seeds nothing when a read fails, since the stored rows still stand', async () => {
            mockGetAccountChainStateRow.mockResolvedValue(priorRow())
            fetchAccountState().mockRejectedValue(new Error('429'))

            await expect(
                fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
            ).rejects.toThrow('429')

            expect(mockInsertAssetHolding).not.toHaveBeenCalled()
        })

        it('reports no change when state and holdings are unchanged', async () => {
            mockGetAccountChainStateRow.mockResolvedValue(priorRow())
            mockRefreshAccountHoldings.mockResolvedValue(false)

            const result = await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

            expect(result).toEqual({
                changed: false,
                holdingsChanged: false,
                observedCursor: 1234,
            })
        })

        it('reports a change when only the authority was removed', async () => {
            mockGetAccountChainStateRow.mockResolvedValue(priorRow())
            mockRefreshAccountHoldings.mockResolvedValue(false)
            fetchAccountState().mockResolvedValue(
                snapshot({
                    chainState: {
                        family: 'algorand',
                        minBalance: new Decimal(100_000),
                        status: 'Online',
                        totalAssetsOptedIn: 2,
                        totalCreatedAssets: 1,
                        totalAppsOptedIn: 0,
                    },
                }),
            )

            const result = await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

            expect(result.changed).toBe(true)
            expect(result.holdingsChanged).toBe(false)
        })

        it('reports a change when only the native balance moved', async () => {
            mockGetAccountChainStateRow.mockResolvedValue(
                priorRow({ nativeBalance: new Decimal(1_499_000) }),
            )
            mockRefreshAccountHoldings.mockResolvedValue(false)

            const result = await fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

            expect(result.changed).toBe(true)
        })
    })

    it('coalesces concurrent fetches for the same account', async () => {
        const [a, b] = await Promise.all([
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
            fetchAndPersistAccount('ADDR1', MAINNET_SCOPE),
        ])

        expect(a).toEqual(b)
        expect(fetchAccountState()).toHaveBeenCalledTimes(1)
    })
})

describe('ensureAccountFetched', () => {
    beforeEach(() => {
        registerFakeNativeAsset()
        vi.clearAllMocks()
        mockInsertAssetHolding.mockResolvedValue(undefined)
        mockRefreshAccountHoldings.mockResolvedValue(true)
        fetchAccountState().mockResolvedValue(snapshot())
    })

    it('skips the fetch when a chain-state row already exists', async () => {
        mockGetAccountChainStateRow.mockResolvedValue({
            accountAddress: 'ADDR1',
            nativeBalance: new Decimal(1),
            chainData: snapshot().chainState,
        })

        await ensureAccountFetched('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).not.toHaveBeenCalled()
    })

    it('fetches when there is no chain-state row yet', async () => {
        mockGetAccountChainStateRow.mockResolvedValue(undefined)

        await ensureAccountFetched('ADDR1', MAINNET_SCOPE)

        expect(fetchAccountState()).toHaveBeenCalledWith(
            'ADDR1',
            MAINNET_SCOPE,
            {
                priorChainState: undefined,
                addedTokenIds: [],
                isPersisted: true,
            },
        )
    })

    it('swallows fetch errors (never throws to the caller)', async () => {
        mockGetAccountChainStateRow.mockResolvedValue(undefined)
        fetchAccountState().mockRejectedValue(new Error('algod down'))

        await expect(
            ensureAccountFetched('ADDR1', MAINNET_SCOPE),
        ).resolves.toBeUndefined()
    })
})

describe('settleAccountFetches', () => {
    beforeEach(() => {
        registerFakeNativeAsset()
        vi.clearAllMocks()
        mockUpsertAccountChainState.mockResolvedValue(undefined)
        mockRefreshAccountHoldings.mockResolvedValue(true)
        mockGetAccountChainStateRow.mockResolvedValue(undefined)
        mockInsertAssetHolding.mockResolvedValue(undefined)
    })

    it('waits for every read in flight, failed ones included', async () => {
        let finish: () => void = () => {}
        fetchAccountState()
            .mockReturnValueOnce(
                new Promise(resolve => {
                    finish = () => resolve(snapshot())
                }),
            )
            .mockRejectedValueOnce(new Error('rpc down'))
        const slow = fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)
        void fetchAndPersistAccount('ADDR2', MAINNET_SCOPE).catch(() => {})
        let isSettled = false
        const settled = settleAccountFetches().then(() => {
            isSettled = true
        })

        await new Promise(resolve => setTimeout(resolve, 0))
        expect(isSettled).toBe(false)

        finish()
        await slow
        await settled

        expect(isSettled).toBe(true)
    })

    it('resolves at once with nothing in flight', async () => {
        await expect(settleAccountFetches()).resolves.toBe(false)
    })

    it('tells whether one of the addresses given had a read in flight', async () => {
        fetchAccountState().mockResolvedValue(snapshot())
        void fetchAndPersistAccount('ADDR1', MAINNET_SCOPE)

        await expect(settleAccountFetches(['ADDR2'])).resolves.toBe(false)
        await expect(settleAccountFetches(['ADDR1'])).resolves.toBe(true)
    })
})
