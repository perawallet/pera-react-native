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
import { createElement, type ReactNode } from 'react'
import { describe, test, expect, beforeEach, vi } from 'vitest'
import { renderHook, act, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { useRemoveAccount } from '../useRemoveAccount'
import { useAccountRemovalTombstoneStore, useAccountsStore } from '../../store'
import {
    forgetRemovedKeys,
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { WalletAccount } from '../../models'
import { cleanupRemovedAccountData } from '../../cleanup'
import { logger } from '@perawallet/wallet-core-shared'
import {
    buildTestAccount,
    TEST_CUSTODY,
    testAccount,
} from '../../__tests__/accountFactory'
import { ETHEREUM, registerChainFamilies } from '../../__tests__/chainFamilies'
import { fakeAccountsChain } from '../../__tests__/fakeAccountsChain'

vi.mock('@perawallet/wallet-core-shared', async importOriginal => {
    const original =
        await importOriginal<typeof import('@perawallet/wallet-core-shared')>()
    const { createMockPersistStorage } = await vi.importActual<
        typeof import('@perawallet/wallet-core-shared/test-utils')
    >('@perawallet/wallet-core-shared/test-utils')
    return {
        ...original,
        registerStore: vi.fn(),
        createPersistStorage: createMockPersistStorage,
    }
})

const removeKeyTreeSpy = vi.fn()

vi.mock('@perawallet/wallet-core-kms', () => ({
    removeKeyTree: (...args: unknown[]) => removeKeyTreeSpy(...args),
}))

// Stands in for the keystore snapshot: id, then the parent it hangs off.
const setKeystore = (...entries: [id: string, parentKeyId?: string][]) => {
    getKeystoreStore().state.keys = entries.map(([id, parentKeyId]) => ({
        id,
        type: parentKeyId ? 'ed25519' : 'seed',
        metadata: parentKeyId ? { parentKeyId } : {},
    })) as never
}

const keyRemoval = () => vi.mocked(getProvider().key.store.remove)

vi.mock('../../cleanup', () => ({
    cleanupRemovedAccountData: vi.fn().mockResolvedValue({
        networksAffected: [],
        prunedAssetIdsByNetwork: {},
    }),
}))

const settleAccountFetches = vi.hoisted(() => vi.fn(async () => false))
vi.mock('../../sync/account-syncer', () => ({ settleAccountFetches }))

const renderWithClient = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    const wrapper = ({ children }: { children: ReactNode }) =>
        createElement(QueryClientProvider, { client: queryClient }, children)
    return renderHook(() => useRemoveAccount(), { wrapper })
}

const ledgerAccount = (address: string, accountIndex: number): WalletAccount =>
    testAccount('hardware', address, {
        id: address,
        custody: { ...TEST_CUSTODY.hardware, accountIndex },
    })

const hdAccount = (
    id: string,
    address: string,
    keyPairId: string,
    account = 0,
): WalletAccount =>
    buildTestAccount(
        {
            kind: 'local',
            seed: TEST_CUSTODY.hd.seed,
            hd: { account, keyIndex: 0 },
        },
        { algorand: { address, keyPairId } },
        { id },
    )

const ids = () => useAccountsStore.getState().accounts.map(a => a.id)

describe('useRemoveAccount', () => {
    beforeEach(async () => {
        await useAccountsStore.persist.rehydrate()
        useAccountsStore.setState({
            accounts: [],
            connectionRevokedThrough: {},
        })
        vi.clearAllMocks()
        useAccountRemovalTombstoneStore.setState({ tombstones: [] })
    })

    test('removes a hardware account by id and keeps siblings from the same device', async () => {
        useAccountsStore.setState({
            accounts: [
                ledgerAccount('LEDGER1', 0),
                ledgerAccount('LEDGER2', 1),
                ledgerAccount('LEDGER3', 2),
            ],
        })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('LEDGER2')
        })

        expect(ids()).toEqual(['LEDGER1', 'LEDGER3'])
        // Hardware accounts hold no local key material.
        expect(keyRemoval()).not.toHaveBeenCalled()
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
        expect(useAccountRemovalTombstoneStore.getState().tombstones).toEqual(
            [],
        )
    })

    test('keeps an account and the seed it shares when both arrive after the caller captured the removal', async () => {
        setKeystore(['seed'], ['key-a', 'seed'], ['key-b', 'seed'])
        const removed = hdAccount('a', 'A', 'key-a')
        useAccountsStore.setState({ accounts: [removed] })
        const { result } = renderWithClient()
        const removeCapturedBeforeWait = result.current

        await act(async () => {
            useAccountsStore
                .getState()
                .addAccount(hdAccount('b', 'B', 'key-b', 1))
        })
        await act(async () => removeCapturedBeforeWait(removed.id))

        expect(ids()).toEqual(['b'])
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('records connection revocation in the same account-state update as removal', async () => {
        const removed = ledgerAccount('REMOVED', 0)
        useAccountsStore.setState({ accounts: [removed] })
        const { result } = renderWithClient()
        const beforeRemoval = Date.now()
        const removalSnapshots: (number | undefined)[] = []
        const unsubscribe = useAccountsStore.subscribe(
            ({ accounts, connectionRevokedThrough }) => {
                if (accounts.length === 0)
                    removalSnapshots.push(connectionRevokedThrough.REMOVED)
            },
        )

        try {
            await act(async () => result.current(removed.id))
        } finally {
            unsubscribe()
        }

        expect(removalSnapshots[0]).toBeGreaterThanOrEqual(beforeRemoval)
        const { setAccounts, connectionRevokedThrough } =
            useAccountsStore.getState()
        await act(async () => setAccounts([removed]))
        expect(useAccountsStore.getState().connectionRevokedThrough).toEqual(
            connectionRevokedThrough,
        )
    })

    test('clamps a revocation cutoff left ahead of a clock corrected backwards when the account is re-added', () => {
        const removed = ledgerAccount('REMOVED', 0)
        const correctedNow = 1_000
        useAccountsStore.setState({
            connectionRevokedThrough: { REMOVED: 5_000, other: 5_000 },
        })
        vi.spyOn(Date, 'now').mockReturnValue(correctedNow)

        try {
            useAccountsStore.getState().setAccounts([removed])
        } finally {
            vi.mocked(Date.now).mockRestore()
        }

        expect(useAccountsStore.getState().connectionRevokedThrough).toEqual({
            REMOVED: correctedNow,
            other: 5_000,
        })
    })

    test('writes the cutoff for a mixed-case EVM address under its lowercase key', async () => {
        registerChainFamilies([ETHEREUM])
        const address = `0x${'aB'.repeat(20)}`
        const removed = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address } },
            { id: 'removed' },
        )
        useAccountsStore.setState({ accounts: [removed] })
        const { result } = renderWithClient()

        await act(async () => result.current(removed.id))

        expect(
            Object.keys(useAccountsStore.getState().connectionRevokedThrough),
        ).toEqual([address.toLowerCase()])
    })

    test('finds a stored lowercase cutoff when the address comes back in its canonical spelling', () => {
        registerChainFamilies([ETHEREUM])
        const address = `0x${'aB'.repeat(20)}`
        const key = address.toLowerCase()
        const returned = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address } },
            { id: 'returned' },
        )
        useAccountsStore.setState({
            connectionRevokedThrough: { [key]: 5_000 },
        })
        vi.spyOn(Date, 'now').mockReturnValue(1_000)

        try {
            useAccountsStore.getState().setAccounts([returned])
        } finally {
            vi.mocked(Date.now).mockRestore()
        }

        expect(useAccountsStore.getState().connectionRevokedThrough).toEqual({
            [key]: 1_000,
        })
    })

    test('removes the child key and sweeps the seed when no other account references it', async () => {
        setKeystore(['kp-alice'], ['kp-alice-ed25519', 'kp-alice'])
        const a = buildTestAccount(
            TEST_CUSTODY.local,
            { algorand: { address: 'ALICE', keyPairId: 'kp-alice-ed25519' } },
            { id: '1', name: 'Alice' },
        )
        useAccountsStore.setState({ accounts: [a] })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('1')
        })

        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(keyRemoval()).toHaveBeenCalledWith('kp-alice-ed25519')
        expect(removeKeyTreeSpy).toHaveBeenCalledWith(
            'kp-alice',
            expect.any(Function),
        )
    })

    test('only removes the child, not the seed, when a sibling HD account still references the same seed', async () => {
        setKeystore(
            ['hd-1'],
            ['hd-1-acc0-idx0-dt9', 'hd-1'],
            ['hd-1-acc1-idx0-dt9', 'hd-1'],
        )
        useAccountsStore.setState({
            accounts: [
                hdAccount('1', 'ADDR1', 'hd-1-acc0-idx0-dt9', 0),
                hdAccount('2', 'ADDR2', 'hd-1-acc1-idx0-dt9', 1),
            ],
        })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('1')
        })

        expect(ids()).toEqual(['2'])
        expect(keyRemoval()).toHaveBeenCalledWith('hd-1-acc0-idx0-dt9')
        expect(keyRemoval()).not.toHaveBeenCalledWith('hd-1-acc1-idx0-dt9')
        expect(removeKeyTreeSpy).not.toHaveBeenCalled()
    })

    test('sweeps the seed when the last HD account on it is removed', async () => {
        setKeystore(['hd-1'], ['hd-1-acc0-idx0-dt9', 'hd-1'])
        useAccountsStore.setState({
            accounts: [hdAccount('1', 'ADDR1', 'hd-1-acc0-idx0-dt9')],
        })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('1')
        })

        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(keyRemoval()).toHaveBeenCalledWith('hd-1-acc0-idx0-dt9')
        expect(removeKeyTreeSpy).toHaveBeenCalledWith(
            'hd-1',
            expect.any(Function),
        )
    })

    describe('the tombstone', () => {
        const aliceAccount = () =>
            buildTestAccount(
                TEST_CUSTODY.local,
                {
                    algorand: {
                        address: 'ALICE',
                        keyPairId: 'kp-alice-ed25519',
                    },
                },
                { id: '1', name: 'Alice' },
            )

        test('is written before the record goes, and the record goes before any key', async () => {
            setKeystore(['kp-alice'], ['kp-alice-ed25519', 'kp-alice'])
            useAccountsStore.setState({ accounts: [aliceAccount()] })
            const order: string[] = []
            const unsubscribeTombstones =
                useAccountRemovalTombstoneStore.subscribe(({ tombstones }) => {
                    order.push(`tombstones:${tombstones.length}`)
                })
            const unsubscribeAccounts = useAccountsStore.subscribe(
                ({ accounts }) => {
                    if (accounts.length === 0) order.push('record-removed')
                },
            )
            keyRemoval().mockImplementation(async () => {
                order.push('key-removed')
            })
            const { result } = renderWithClient()

            try {
                await act(async () => result.current('1'))
            } finally {
                unsubscribeTombstones()
                unsubscribeAccounts()
            }

            expect(order.slice(0, 1)).toEqual(['tombstones:1'])
            expect(order.indexOf('record-removed')).toBeLessThan(
                order.indexOf('key-removed'),
            )
            expect(order.at(-1)).toBe('tombstones:0')
        })

        test('names the keys and the seed the account alone held', async () => {
            setKeystore(['kp-alice'], ['kp-alice-ed25519', 'kp-alice'])
            useAccountsStore.setState({ accounts: [aliceAccount()] })
            keyRemoval().mockRejectedValueOnce(new Error('keystore busy'))
            const errorSpy = vi
                .spyOn(logger, 'error')
                .mockImplementation(() => {})
            const { result } = renderWithClient()

            await act(async () => result.current('1'))

            expect(
                useAccountRemovalTombstoneStore.getState().tombstones,
            ).toEqual([
                {
                    accountId: '1',
                    keyIds: ['kp-alice-ed25519'],
                    seedIds: ['kp-alice'],
                    belowSeedIds: ['kp-alice-ed25519'],
                },
            ])
            errorSpy.mockRestore()
        })

        test('cleans the copies of a key the keystore no longer has', async () => {
            setKeystore()
            useAccountsStore.setState({ accounts: [aliceAccount()] })
            const { result } = renderWithClient()

            await act(async () => result.current('1'))

            expect(vi.mocked(forgetRemovedKeys)).toHaveBeenCalledWith(
                ['kp-alice-ed25519'],
                { keyIds: [], isHeld: expect.any(Function) },
            )
            expect(
                useAccountRemovalTombstoneStore.getState().tombstones,
            ).toEqual([])
        })

        test('survives a key removal that throws, with the account already gone', async () => {
            setKeystore(['kp-alice'], ['kp-alice-ed25519', 'kp-alice'])
            useAccountsStore.setState({ accounts: [aliceAccount()] })
            keyRemoval().mockRejectedValueOnce(new Error('keystore busy'))
            const errorSpy = vi
                .spyOn(logger, 'error')
                .mockImplementation(() => {})
            const { result } = renderWithClient()

            await act(async () => {
                await expect(result.current('1')).resolves.toBeUndefined()
            })

            expect(ids()).toEqual([])
            expect(
                useAccountRemovalTombstoneStore.getState().tombstones,
            ).toHaveLength(1)
            expect(errorSpy).toHaveBeenCalled()
            expect(removeKeyTreeSpy).not.toHaveBeenCalled()
            errorSpy.mockRestore()
        })

        test('is not written for an account that holds no keys', async () => {
            useAccountsStore.setState({
                accounts: [ledgerAccount('LEDGER1', 0)],
            })
            const { result } = renderWithClient()

            await act(async () => result.current('LEDGER1'))

            expect(
                useAccountRemovalTombstoneStore.getState().tombstones,
            ).toEqual([])
        })
    })

    test('fires the cleanup job with the removed address', async () => {
        useAccountsStore.setState({
            accounts: [
                ledgerAccount('LEDGER1', 0),
                ledgerAccount('LEDGER2', 1),
            ],
        })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('LEDGER2')
        })

        expect(cleanupRemovedAccountData).toHaveBeenCalledWith({
            accountAddress: 'LEDGER2',
        })
    })

    test('cleans up again once a read that was in flight has saved its rows', async () => {
        let landRead: (hadRead: boolean) => void = () => {}
        settleAccountFetches.mockReturnValueOnce(
            new Promise(resolve => {
                landRead = resolve
            }),
        )
        useAccountsStore.setState({ accounts: [ledgerAccount('LEDGER1', 0)] })
        const { result } = renderWithClient()

        await act(async () => result.current('LEDGER1'))
        expect(settleAccountFetches).toHaveBeenCalledWith(['LEDGER1'])
        expect(cleanupRemovedAccountData).toHaveBeenCalledTimes(1)
        landRead(true)

        await waitFor(() =>
            expect(cleanupRemovedAccountData).toHaveBeenCalledTimes(2),
        )
    })

    test('revokes no session of an address another account still holds', async () => {
        const address = '0xshared'
        const watched = buildTestAccount(
            TEST_CUSTODY.watch,
            {
                ethereum: { address },
                base: { address: '0xalone' },
            },
            { id: 'watched' },
        )
        const own = buildTestAccount(
            TEST_CUSTODY.local,
            { polygon: { address, keyPairId: 'key' } },
            { id: 'own' },
        )
        useAccountsStore.setState({ accounts: [watched, own] })
        const { result } = renderWithClient()

        await act(async () => result.current('watched'))

        expect(
            Object.keys(useAccountsStore.getState().connectionRevokedThrough),
        ).toEqual(['0xalone'])
    })

    test('revokes the sessions of an address only a watch account still holds', async () => {
        const address = '0xshared'
        const watched = buildTestAccount(
            TEST_CUSTODY.watch,
            { ethereum: { address } },
            { id: 'watched' },
        )
        const own = buildTestAccount(
            TEST_CUSTODY.local,
            { polygon: { address, keyPairId: 'key' } },
            { id: 'own' },
        )
        useAccountsStore.setState({ accounts: [watched, own] })
        const { result } = renderWithClient()

        await act(async () => result.current('own'))

        expect(
            Object.keys(useAccountsStore.getState().connectionRevokedThrough),
        ).toEqual(['0xshared'])
    })

    test('invalidates account and asset caches after cleanup resolves', async () => {
        useAccountsStore.setState({
            accounts: [
                ledgerAccount('LEDGER1', 0),
                ledgerAccount('LEDGER2', 1),
            ],
        })
        const invalidateSpy = vi.spyOn(
            QueryClient.prototype,
            'invalidateQueries',
        )

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('LEDGER2')
        })

        // The cleanup .then() runs on a microtask after removal resolves.
        await waitFor(() => expect(invalidateSpy).toHaveBeenCalled())

        // Collect the predicates passed to invalidateQueries and confirm one
        // targets 'accounts' queries and one targets 'assets' queries.
        const predicates = invalidateSpy.mock.calls
            .map(
                ([arg]) =>
                    (arg as { predicate?: (q: unknown) => boolean })?.predicate,
            )
            .filter(
                (p): p is (q: unknown) => boolean => typeof p === 'function',
            )

        const matches = (queryKey: unknown[]) =>
            predicates.some(p => p({ queryKey } as never))

        expect(
            matches([
                'accounts',
                'summary',
                {
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                },
            ]),
        ).toBe(true)
        expect(
            matches([
                'assets',
                {
                    assetIDs: [],
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                },
            ]),
        ).toBe(true)

        invalidateSpy.mockRestore()
    })

    test('evicts the removed account cached queries after cleanup resolves', async () => {
        useAccountsStore.setState({
            accounts: [
                ledgerAccount('LEDGER1', 0),
                ledgerAccount('LEDGER2', 1),
            ],
        })
        const removeSpy = vi.spyOn(QueryClient.prototype, 'removeQueries')

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('LEDGER2')
        })

        await waitFor(() => expect(removeSpy).toHaveBeenCalled())

        // The eviction predicate targets the removed address only — sibling
        // accounts' cached queries are left untouched.
        const predicates = removeSpy.mock.calls
            .map(
                ([arg]) =>
                    (arg as { predicate?: (q: unknown) => boolean })?.predicate,
            )
            .filter(
                (p): p is (q: unknown) => boolean => typeof p === 'function',
            )
        const matches = (queryKey: unknown[]) =>
            predicates.some(p => p({ queryKey } as never))

        expect(
            matches([
                'accounts',
                'balance',
                {
                    address: 'LEDGER2',
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                },
            ]),
        ).toBe(true)
        expect(
            matches([
                'accounts',
                'balance',
                {
                    address: 'LEDGER1',
                    scope: {
                        chainId: 'algorand',
                        networkId: 'mainnet',
                    } as const,
                },
            ]),
        ).toBe(false)

        removeSpy.mockRestore()
    })

    test('does not surface cleanup failures to the removal flow', async () => {
        useAccountsStore.setState({
            accounts: [
                ledgerAccount('LEDGER1', 0),
                ledgerAccount('LEDGER2', 1),
            ],
        })
        vi.mocked(cleanupRemovedAccountData).mockRejectedValueOnce(
            new Error('cleanup boom'),
        )
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderWithClient()

        // Removal itself must resolve even though cleanup rejects.
        await act(async () => {
            await expect(result.current('LEDGER2')).resolves.toBeUndefined()
        })

        await waitFor(() => expect(errorSpy).toHaveBeenCalled())

        // The account was still removed.
        expect(ids()).toEqual(['LEDGER1'])

        errorSpy.mockRestore()
    })

    test('removes the keys and cleans up the address the account holds on every chain', async () => {
        setKeystore(['seed-1'], ['k-fake', 'seed-1'], ['k-eth', 'seed-1'])
        const spanning = buildTestAccount(
            TEST_CUSTODY.local,
            {
                algorand: { address: 'FAKE-ADDR', keyPairId: 'k-fake' },
                ethereum: { address: '0xADDR', keyPairId: 'k-eth' },
            },
            { id: 'spanning' },
        )
        useAccountsStore.setState({ accounts: [spanning] })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('spanning')
        })

        expect(keyRemoval()).toHaveBeenCalledWith('k-fake')
        expect(keyRemoval()).toHaveBeenCalledWith('k-eth')
        expect(removeKeyTreeSpy).toHaveBeenCalledWith(
            'seed-1',
            expect.any(Function),
        )
        await waitFor(() =>
            expect(cleanupRemovedAccountData).toHaveBeenCalledTimes(2),
        )
        expect(cleanupRemovedAccountData).toHaveBeenCalledWith({
            accountAddress: 'FAKE-ADDR',
        })
        expect(cleanupRemovedAccountData).toHaveBeenCalledWith({
            accountAddress: '0xADDR',
        })
    })

    test('cleans up every address even when one address fails', async () => {
        setKeystore(['seed-1'], ['k-fake', 'seed-1'], ['k-eth', 'seed-1'])
        const spanning = buildTestAccount(
            TEST_CUSTODY.local,
            {
                algorand: { address: 'FAKE-ADDR', keyPairId: 'k-fake' },
                ethereum: { address: '0xADDR', keyPairId: 'k-eth' },
            },
            { id: 'spanning' },
        )
        useAccountsStore.setState({ accounts: [spanning] })
        vi.mocked(cleanupRemovedAccountData).mockRejectedValueOnce(
            new Error('database busy'),
        )
        const errorSpy = vi.spyOn(logger, 'error').mockImplementation(() => {})

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('spanning')
        })

        await waitFor(() => expect(errorSpy).toHaveBeenCalled())
        expect(cleanupRemovedAccountData).toHaveBeenCalledTimes(2)
        errorSpy.mockRestore()
    })

    describe('an account another one delegates its signing to', () => {
        beforeEach(() => {
            const authority = ledgerAccount('LEDGER1', 0)
            const delegated = ledgerAccount('LEDGER2', 1)
            useAccountsStore.setState({ accounts: [authority, delegated] })
            vi.mocked(
                fakeAccountsChain().adapter.authority!.accountsDelegatedTo,
            ).mockImplementation(address =>
                address === 'LEDGER1' ? [delegated] : [],
            )
        })

        test('is not removed', async () => {
            const { result } = renderWithClient()

            await expect(result.current('LEDGER1')).rejects.toMatchObject({
                name: 'AccountIsAuthorityError',
                dependentCount: 1,
            })

            expect(ids()).toEqual(['LEDGER1', 'LEDGER2'])
            expect(cleanupRemovedAccountData).not.toHaveBeenCalled()
        })

        test('is removed for a caller that has to clear its record', async () => {
            const { result } = renderWithClient()

            await act(async () =>
                result.current('LEDGER1', { allowDelegatedAccounts: true }),
            )

            expect(ids()).toEqual(['LEDGER2'])
        })
    })

    test('leaves the wallet as it is for an unknown id', async () => {
        useAccountsStore.setState({ accounts: [ledgerAccount('LEDGER1', 0)] })

        const { result } = renderWithClient()

        await act(async () => {
            await result.current('missing')
        })

        expect(ids()).toEqual(['LEDGER1'])
        expect(keyRemoval()).not.toHaveBeenCalled()
    })

    describe('a standalone key with no seed above it', () => {
        const rawKeyAccount = (id: string, address: string): WalletAccount =>
            buildTestAccount(
                TEST_CUSTODY.local,
                { algorand: { address, keyPairId: 'raw-key' } },
                { id },
            )

        test('deletes the key when no other account references it', async () => {
            setKeystore(['raw-key'])
            useAccountsStore.setState({
                accounts: [rawKeyAccount('1', 'RAW1')],
            })
            const { result } = renderWithClient()

            await act(async () => {
                await result.current('1')
            })

            expect(keyRemoval()).toHaveBeenCalledWith('raw-key')
            expect(removeKeyTreeSpy).not.toHaveBeenCalled()
        })

        test('keeps the key while another account still references it', async () => {
            setKeystore(['raw-key'])
            useAccountsStore.setState({
                accounts: [
                    rawKeyAccount('1', 'RAW1'),
                    rawKeyAccount('2', 'RAW2'),
                ],
            })
            const { result } = renderWithClient()

            await act(async () => {
                await result.current('1')
            })

            expect(keyRemoval()).not.toHaveBeenCalled()
        })
    })
})
