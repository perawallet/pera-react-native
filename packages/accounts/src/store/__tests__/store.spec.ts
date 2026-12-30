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

import { describe, test, expect, beforeEach, afterEach, vi } from 'vitest'
import { act } from '@testing-library/react'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { AccountChains, WalletAccount } from '../../models'
import { toScopeKey } from '@perawallet/wallet-core-chain-contract'
import {
    MAINNET_SCOPE,
    TESTNET_SCOPE,
    type FakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import {
    buildTestAccount,
    TEST_CUSTODY,
    testAccount,
    type TestCustody,
} from '../../__tests__/accountFactory'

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

const STORE_KEY = 'accounts-store'

const account = (
    custody: TestCustody,
    address: string,
    overrides: Partial<WalletAccount> = {},
): WalletAccount => testAccount(custody, address, { id: address, ...overrides })

const on = (
    custody: TestCustody,
    id: string,
    chains: AccountChains,
): WalletAccount => buildTestAccount(TEST_CUSTODY[custody], chains, { id })

const hardwareDetails = {
    ...TEST_CUSTODY.hardware.device,
    accountIndex: 0,
}

describe('useAccountsStore', () => {
    let useAccountsStore: typeof import('../store').useAccountsStore
    let fake: FakeAccountsChain

    // The store reads the registry its own module graph imports, so both are
    // re-imported together after every reset.
    const loadStore = async () => {
        vi.resetModules()
        const { registerFakeAccountsChain } =
            await import('../../__tests__/fakeAccountsChain')
        fake = registerFakeAccountsChain()
        const module = await import('../store')
        useAccountsStore = module.useAccountsStore
        return module
    }

    beforeEach(async () => {
        getProvider().keyValueStorage.removeItem(STORE_KEY)
        await loadStore()
    })

    test('defaults to an empty list, and setAccounts replaces it', () => {
        expect(useAccountsStore.getState().accounts).toEqual([])
        const a1 = account('local', 'A')
        const a2 = account('local', 'B')
        const a3 = account('local', 'C')

        useAccountsStore.getState().setAccounts([a1, a2])
        expect(useAccountsStore.getState().accounts).toEqual([a1, a2])

        useAccountsStore.getState().setAccounts([a1, a3])
        expect(useAccountsStore.getState().accounts).toEqual([a1, a3])
    })

    describe('setAccounts duplicate resolution', () => {
        // Ranks come from the chain's `duplicateRank`: the fake ranks
        // hardware > local > multisig > watch.
        test.each([
            ['watch', 'hardware'],
            ['watch', 'local'],
            ['watch', 'hd'],
            ['watch', 'multisig'],
            ['multisig', 'local'],
            ['local', 'hardware'],
        ] as const)(
            'a %s and a %s account on one address: the higher rank survives in either order',
            (lower, higher) => {
                const loser = account(lower, 'DUPE', { id: 'loser' })
                const winner = account(higher, 'DUPE', { id: 'winner' })

                for (const order of [
                    [loser, winner],
                    [winner, loser],
                ]) {
                    useAccountsStore.getState().setAccounts(order)

                    expect(useAccountsStore.getState().accounts).toEqual([
                        winner,
                    ])
                }
                expect(fake.adapter.duplicateRank).toHaveBeenCalledWith(winner)
            },
        )

        test('places the surviving entry at the first occurrence position', () => {
            const first = account('local', 'FIRST')
            const watch = account('watch', 'DUPE', { id: 'watch' })
            const last = account('local', 'LAST')
            const hardware = account('hardware', 'DUPE', { id: 'hardware' })

            useAccountsStore
                .getState()
                .setAccounts([first, watch, last, hardware])

            expect(useAccountsStore.getState().accounts).toEqual([
                first,
                hardware,
                last,
            ])
        })

        test('keeps the first occurrence when both entries rank equally', () => {
            const a1 = account('local', 'DUPE', { id: '1' })
            const a2 = account('local', 'DUPE', { id: '2' })

            useAccountsStore.getState().setAccounts([a1, a2])

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['1'],
            )
        })

        test('keeps the first occurrence on a chain that ranks no duplicates', async () => {
            const { registerFakeAccountsChain } =
                await import('../../__tests__/fakeAccountsChain')
            registerFakeAccountsChain({ duplicateRank: undefined })
            const watch = account('watch', 'DUPE', { id: 'watch' })
            const hardware = account('hardware', 'DUPE', { id: 'hardware' })

            useAccountsStore.getState().setAccounts([watch, hardware])

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['watch'],
            )
        })

        test('returns a duplicate-free list unchanged and in order', () => {
            const accounts = [
                account('watch', 'A'),
                account('local', 'B'),
                account('explicit', 'C'),
            ]

            useAccountsStore.getState().setAccounts(accounts)

            expect(useAccountsStore.getState().accounts).toEqual(accounts)
        })

        test('collapses accounts sharing an address on a second chain, the higher rank in the first position', async () => {
            const { accountsChainAdapters } =
                await import('../../chain-adapter')
            accountsChainAdapters.register({
                ...fake.adapter,
                chainId: 'ethereum',
            })
            const watch = on('watch', 'watch', {
                algorand: { address: 'WATCH' },
                ethereum: { address: '0xDUPE' },
            })
            const other = on('watch', 'other', {
                algorand: { address: 'OTHER' },
            })
            const hd = on('hd', 'hd', {
                algorand: { address: 'HD', keyPairId: 'kp-hd' },
                ethereum: { address: '0xDUPE', keyPairId: 'kp-hd-eth' },
            })

            useAccountsStore.getState().setAccounts([watch, other, hd])

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['hd', 'other'],
            )
        })

        test('the same address on two different chains is not a duplicate', () => {
            const onFake = on('watch', 'fake', {
                algorand: { address: 'SAME' },
            })
            const onOther = on('watch', 'other', {
                ethereum: { address: 'SAME' },
            })

            useAccountsStore.getState().setAccounts([onFake, onOther])

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['fake', 'other'],
            )
        })
    })

    describe('selection', () => {
        const a1 = account('local', 'A', { id: '1' })
        const a2 = account('local', 'B', { id: '2' })
        const a3 = account('local', 'C', { id: '3' })

        test('getSelectedAccount returns the account the id selects', () => {
            useAccountsStore.getState().setAccounts([a1, a2])
            expect(useAccountsStore.getState().getSelectedAccount()).toEqual(a1)

            useAccountsStore.getState().setSelectedAccountId('2')
            expect(useAccountsStore.getState().getSelectedAccount()).toEqual(a2)

            useAccountsStore.getState().setSelectedAccountId(null)
            expect(useAccountsStore.getState().getSelectedAccount()).toBeNull()
        })

        test('setSelectedAccountId refuses an id that is not an account', () => {
            useAccountsStore.getState().setAccounts([a1, a2])

            useAccountsStore.getState().setSelectedAccountId('ghost')

            expect(useAccountsStore.getState().selectedAccountId).toBe('1')
        })

        test('setAccounts selects the first remaining account when the selected one is removed', () => {
            useAccountsStore.getState().setAccounts([a1, a2])
            useAccountsStore.getState().setSelectedAccountId('1')

            useAccountsStore.getState().setAccounts([a2])

            expect(useAccountsStore.getState().selectedAccountId).toBe('2')
        })

        test('setAccounts resets to null when all accounts are removed', () => {
            useAccountsStore.getState().setAccounts([a1])

            useAccountsStore.getState().setAccounts([])

            expect(useAccountsStore.getState().selectedAccountId).toBeNull()
            expect(useAccountsStore.getState().getSelectedAccount()).toBeNull()
        })

        test('setAccounts auto-selects the first account when nothing is selected', () => {
            expect(useAccountsStore.getState().selectedAccountId).toBeNull()

            useAccountsStore.getState().setAccounts([a1])

            expect(useAccountsStore.getState().selectedAccountId).toBe('1')
        })

        test('setAccounts preserves a selection that still exists', () => {
            useAccountsStore.getState().setAccounts([a1, a2])
            useAccountsStore.getState().setSelectedAccountId('2')

            useAccountsStore.getState().setAccounts([a2, a3])

            expect(useAccountsStore.getState().selectedAccountId).toBe('2')
        })

        test('the manual order keeps known ids and appends new ones', () => {
            useAccountsStore.getState().setAccounts([a1, a2])
            useAccountsStore.getState().setManualAccountOrder(['2', '1'])

            useAccountsStore.getState().setAccounts([a1, a2, a3])
            expect(useAccountsStore.getState().manualAccountOrder).toEqual([
                '2',
                '1',
                '3',
            ])

            useAccountsStore.getState().setAccounts([a3, a1])
            expect(useAccountsStore.getState().manualAccountOrder).toEqual([
                '1',
                '3',
            ])
        })
    })

    test('resetState reverts state to initial values', () => {
        useAccountsStore.getState().setAccounts([account('local', 'A')])

        act(() => {
            useAccountsStore.getState().resetState()
        })

        expect(useAccountsStore.getState().accounts).toEqual([])
        expect(useAccountsStore.getState().selectedAccountId).toBeNull()
    })

    describe('setAccounts naming', () => {
        test('names unnamed accounts in order, one past the highest number any account shows', () => {
            useAccountsStore
                .getState()
                .setAccounts([
                    account('watch', 'A', { name: 'Account #4' }),
                    account('watch', 'B', { name: '' }),
                    account('watch', 'C', { name: 'Savings' }),
                    account('watch', 'D', { name: '   ' }),
                ])

            expect(
                useAccountsStore.getState().accounts.map(({ name }) => name),
            ).toEqual(['Account #4', 'Account #5', 'Savings', 'Account #6'])
        })

        test("never reuses a removed account's number", () => {
            const kept = account('watch', 'A', { name: 'Account #1' })
            useAccountsStore
                .getState()
                .setAccounts([
                    kept,
                    account('watch', 'B', { name: 'Account #2' }),
                ])
            useAccountsStore.getState().setAccounts([kept])

            const stored = useAccountsStore
                .getState()
                .addAccount(account('watch', 'C', { name: '' }))

            expect(stored.name).toBe('Account #2')
        })
    })

    describe('addAccount', () => {
        test('appends an account whose addresses are free', () => {
            const existing = account('watch', 'A')
            const added = account('watch', 'B')
            useAccountsStore.getState().setAccounts([existing])

            useAccountsStore.getState().addAccount(added)

            expect(useAccountsStore.getState().accounts).toEqual([
                existing,
                added,
            ])
        })

        test('returns the stored account, named when it arrived without one', () => {
            useAccountsStore
                .getState()
                .setAccounts([account('watch', 'A', { name: 'Account #2' })])

            const stored = useAccountsStore
                .getState()
                .addAccount(account('watch', 'B', { name: '' }))

            expect(stored.name).toBe('Account #3')
            expect(useAccountsStore.getState().accounts[1]).toBe(stored)
        })

        test('throws naming the existing account by id when an address is taken on the same chain', async () => {
            const { DuplicateAccountError } = await import('../../errors')
            const existing = on('watch', 'existing-id', {
                algorand: { address: 'A' },
                ethereum: { address: '0xDUPE' },
            })
            useAccountsStore.getState().setAccounts([existing])

            const add = () =>
                useAccountsStore.getState().addAccount(
                    on('watch', 'added', {
                        ethereum: { address: '0xDUPE' },
                    }),
                )

            expect(add).toThrow(DuplicateAccountError)
            expect(add).toThrow(
                /0xDUPE is already in the wallet as existing-id/,
            )
            expect(useAccountsStore.getState().accounts).toEqual([existing])
        })

        test('accepts an address that an existing account holds only on a different chain', () => {
            useAccountsStore
                .getState()
                .setAccounts([
                    on('watch', 'existing', { algorand: { address: 'SAME' } }),
                ])

            useAccountsStore
                .getState()
                .addAccount(
                    on('watch', 'added', { ethereum: { address: 'SAME' } }),
                )

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['existing', 'added'],
            )
        })
    })

    describe('addAccounts', () => {
        test('appends to the list held when it runs, whatever the caller read earlier', async () => {
            useAccountsStore.getState().setAccounts([account('watch', 'A')])
            const addAfterAWait = async (address: string) => {
                const { addAccounts } = useAccountsStore.getState()
                await Promise.resolve()
                addAccounts([account('watch', address)])
            }

            await Promise.all([addAfterAWait('B'), addAfterAWait('C')])

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['A', 'B', 'C'],
            )
            expect(useAccountsStore.getState().manualAccountOrder).toEqual([
                'A',
                'B',
                'C',
            ])
        })

        test('tells subscribers once, with the selection and order already in step', () => {
            const seen: unknown[] = []
            const unsubscribe = useAccountsStore.subscribe(state =>
                seen.push({
                    selected: state.selectedAccountId,
                    order: state.manualAccountOrder,
                }),
            )

            useAccountsStore
                .getState()
                .addAccounts([account('watch', 'A'), account('watch', 'B')])
            unsubscribe()

            expect(seen).toEqual([{ selected: 'A', order: ['A', 'B'] }])
        })

        test('keeps the higher ranked of two accounts on one address', () => {
            useAccountsStore.getState().setAccounts([account('watch', 'DUPE')])
            const hardware = account('hardware', 'DUPE', { id: 'hardware' })

            useAccountsStore.getState().addAccounts([hardware])

            expect(useAccountsStore.getState().accounts).toEqual([hardware])
            expect(useAccountsStore.getState().selectedAccountId).toBe(
                'hardware',
            )
        })

        test('names an unnamed account past the numbers already held', () => {
            useAccountsStore
                .getState()
                .setAccounts([account('watch', 'A', { name: 'Account #2' })])

            useAccountsStore
                .getState()
                .addAccounts([account('watch', 'B', { name: '' })])

            expect(useAccountsStore.getState().accounts[1].name).toBe(
                'Account #3',
            )
        })

        test('keeps a selection and a launch pin that still resolve', () => {
            useAccountsStore
                .getState()
                .setAccounts([account('watch', 'A'), account('watch', 'B')])
            useAccountsStore.getState().setSelectedAccountId('B')
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'B')

            useAccountsStore.getState().addAccounts([account('watch', 'C')])

            expect(useAccountsStore.getState().selectedAccountId).toBe('B')
            expect(useAccountsStore.getState().launchAccountId).toBe('B')
        })

        test('writes nothing for an empty list', () => {
            const listener = vi.fn()
            const unsubscribe = useAccountsStore.subscribe(listener)

            useAccountsStore.getState().addAccounts([])
            unsubscribe()

            expect(listener).not.toHaveBeenCalled()
        })
    })

    describe('writeAccountOverWatch', () => {
        test('takes the place and id of the watch account holding its address', () => {
            useAccountsStore
                .getState()
                .setAccounts([
                    account('watch', 'A'),
                    account('watch', 'DUPE', { id: 'watched', name: 'Cold' }),
                    account('watch', 'B'),
                ])

            const stored = useAccountsStore
                .getState()
                .writeAccountOverWatch(
                    account('local', 'DUPE', { id: 'signer', name: '' }),
                )

            expect(stored).toMatchObject({ id: 'watched', name: 'Cold' })
            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['A', 'watched', 'B'],
            )
            expect(useAccountsStore.getState().accounts[1]).toBe(stored)
        })

        test('replaces the account with its id', () => {
            const held = account('local', 'A', { name: 'Old' })
            useAccountsStore.getState().setAccounts([held])

            const stored = useAccountsStore
                .getState()
                .writeAccountOverWatch({ ...held, name: 'New' })

            expect(useAccountsStore.getState().accounts).toEqual([stored])
            expect(stored.name).toBe('New')
        })

        test('appends an account nothing watches', () => {
            useAccountsStore.getState().setAccounts([account('watch', 'A')])

            useAccountsStore
                .getState()
                .writeAccountOverWatch(account('local', 'B'))

            expect(useAccountsStore.getState().accounts.map(a => a.id)).toEqual(
                ['A', 'B'],
            )
        })

        test('rejects an address another account already signs for, writing nothing', async () => {
            const { DuplicateAccountError } = await import('../../errors')
            useAccountsStore
                .getState()
                .setAccounts([account('local', 'DUPE', { id: 'held' })])
            const before = useAccountsStore.getState().accounts

            const write = () =>
                useAccountsStore
                    .getState()
                    .writeAccountOverWatch(
                        account('local', 'DUPE', { id: 'late' }),
                    )

            expect(write).toThrow(DuplicateAccountError)
            expect(useAccountsStore.getState().accounts).toBe(before)
        })
    })

    describe('addDelegatedWatchAccounts', () => {
        test('appends watch accounts holding just the address, and records the source as their authority on the scanned network', async () => {
            const added = await useAccountsStore
                .getState()
                .addDelegatedWatchAccounts('SRC', ['R1'], TESTNET_SCOPE)

            expect(added).toBe(1)
            const [r1] = useAccountsStore.getState().accounts
            expect(r1.custody).toEqual({ kind: 'watch' })
            expect(r1.chains).toEqual({
                algorand: {
                    address: 'R1',
                    enabledAt: expect.any(Number),
                    enabledBy: 'created',
                },
            })
            // Imported after resetModules, so it reads this graph's slice.
            const { authorityOf } = await import('../../credentials/accessors')
            expect(authorityOf(r1, TESTNET_SCOPE)).toBe('SRC')
            expect(authorityOf(r1, MAINNET_SCOPE)).toBeNull()
        })

        test('skips addresses already held', async () => {
            useAccountsStore.getState().setAccounts([account('local', 'R1')])

            await expect(
                useAccountsStore
                    .getState()
                    .addDelegatedWatchAccounts(
                        'SRC',
                        ['R1', 'R2'],
                        TESTNET_SCOPE,
                    ),
            ).resolves.toBe(1)
            expect(useAccountsStore.getState().accounts).toHaveLength(2)
        })

        test('skips an address added while its authority is being recorded', async () => {
            const adding = useAccountsStore
                .getState()
                .addDelegatedWatchAccounts('SRC', ['R1', 'R2'], TESTNET_SCOPE)
            useAccountsStore.getState().addAccounts([account('local', 'R1')])

            await expect(adding).resolves.toBe(1)
            expect(
                useAccountsStore.getState().accounts.map(a => a.custody.kind),
            ).toEqual(['local', 'watch'])
        })
    })

    describe('upgradeWatchAccountToHardware', () => {
        test('replaces a watch account with a hardware account, preserving id, name and chains', () => {
            useAccountsStore.getState().setAccounts([
                account('watch', 'WATCHED', {
                    id: 'w1',
                    name: 'My Ledger (watched)',
                }),
            ])

            const upgraded = useAccountsStore
                .getState()
                .upgradeWatchAccountToHardware(
                    'w1',
                    { ...hardwareDetails, accountIndex: 3 },
                    MAINNET_SCOPE.chainId,
                )

            expect(upgraded).toBe(true)
            expect(useAccountsStore.getState().accounts[0]).toStrictEqual({
                id: 'w1',
                name: 'My Ledger (watched)',
                custody: {
                    kind: 'hardware',
                    device: TEST_CUSTODY.hardware.device,
                    accountIndex: 3,
                },
                chains: {
                    algorand: {
                        address: 'WATCHED',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            })
        })

        test('refuses to touch a non-watch account', () => {
            const signer = account('local', 'SIGNER')
            useAccountsStore.getState().setAccounts([signer])

            const upgraded = useAccountsStore
                .getState()
                .upgradeWatchAccountToHardware(
                    'SIGNER',
                    hardwareDetails,
                    MAINNET_SCOPE.chainId,
                )

            expect(upgraded).toBe(false)
            expect(useAccountsStore.getState().accounts[0]).toEqual(signer)
        })

        test('is a no-op for an unknown id', () => {
            expect(
                useAccountsStore
                    .getState()
                    .upgradeWatchAccountToHardware(
                        'MISSING',
                        hardwareDetails,
                        MAINNET_SCOPE.chainId,
                    ),
            ).toBe(false)
            expect(useAccountsStore.getState().accounts).toEqual([])
        })
    })

    describe('updateHardwareDetails', () => {
        test('re-binds the hardware custody when the device id changes', () => {
            useAccountsStore
                .getState()
                .setAccounts([account('hardware', 'HW', { name: 'Ledger 1' })])

            const updated = useAccountsStore
                .getState()
                .updateHardwareDetails(
                    'HW',
                    { ...hardwareDetails, deviceId: 'new-device' },
                    MAINNET_SCOPE.chainId,
                )

            expect(updated).toBe(true)
            const [stored] = useAccountsStore.getState().accounts
            expect(stored.custody).toEqual({
                kind: 'hardware',
                device: {
                    ...TEST_CUSTODY.hardware.device,
                    deviceId: 'new-device',
                },
                accountIndex: 0,
            })
            expect(stored.name).toBe('Ledger 1')
            expect(stored.chains).toEqual({
                algorand: { address: 'HW', enabledAt: 0, enabledBy: 'created' },
            })
        })

        test('is a no-op when the details are unchanged', () => {
            useAccountsStore.getState().setAccounts([account('hardware', 'HW')])

            expect(
                useAccountsStore
                    .getState()
                    .updateHardwareDetails(
                        'HW',
                        { ...hardwareDetails },
                        MAINNET_SCOPE.chainId,
                    ),
            ).toBe(false)
        })

        test('refuses to touch a non-hardware account', () => {
            const watch = account('watch', 'WATCHED')
            useAccountsStore.getState().setAccounts([watch])

            expect(
                useAccountsStore
                    .getState()
                    .updateHardwareDetails(
                        'WATCHED',
                        hardwareDetails,
                        MAINNET_SCOPE.chainId,
                    ),
            ).toBe(false)
            expect(useAccountsStore.getState().accounts[0]).toEqual(watch)
        })
    })

    describe('launch account preference', () => {
        const alice = account('local', 'ALICE', { id: 'alice' })
        const bob = account('local', 'BOB', { id: 'bob' })

        beforeEach(() => {
            useAccountsStore.getState().setAccounts([alice, bob])
        })

        test('defaults to lastUsed with no pinned account', () => {
            const { launchAccountMode, launchAccountId } =
                useAccountsStore.getState()

            expect(launchAccountMode).toBe('lastUsed')
            expect(launchAccountId).toBeNull()
        })

        test('pins a specific account', () => {
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'bob')

            expect(useAccountsStore.getState()).toMatchObject({
                launchAccountMode: 'specific',
                launchAccountId: 'bob',
            })
        })

        test('refuses to pin an id that is not a known account', () => {
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'ghost')

            expect(useAccountsStore.getState()).toMatchObject({
                launchAccountMode: 'lastUsed',
                launchAccountId: null,
            })
        })

        test('refuses to pin specific mode with no id at all', () => {
            useAccountsStore.getState().setLaunchAccountPreference('specific')

            expect(useAccountsStore.getState().launchAccountMode).toBe(
                'lastUsed',
            )
        })

        test('switching back to lastUsed clears the pinned account', () => {
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'bob')

            useAccountsStore.getState().setLaunchAccountPreference('lastUsed')

            expect(useAccountsStore.getState()).toMatchObject({
                launchAccountMode: 'lastUsed',
                launchAccountId: null,
            })
        })

        test('reverts to lastUsed when the pinned account is removed', () => {
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'bob')

            useAccountsStore.getState().setAccounts([alice])

            expect(useAccountsStore.getState()).toMatchObject({
                launchAccountMode: 'lastUsed',
                launchAccountId: null,
            })
        })

        test('keeps the pin when an unrelated account is removed', () => {
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'bob')

            useAccountsStore.getState().setAccounts([bob])

            expect(useAccountsStore.getState()).toMatchObject({
                launchAccountMode: 'specific',
                launchAccountId: 'bob',
            })
        })

        test('applyLaunchAccountPreference selects the pinned account', () => {
            useAccountsStore.getState().setSelectedAccountId('alice')
            useAccountsStore
                .getState()
                .setLaunchAccountPreference('specific', 'bob')

            useAccountsStore.getState().applyLaunchAccountPreference()

            expect(useAccountsStore.getState().selectedAccountId).toBe('bob')
        })

        test('applyLaunchAccountPreference leaves a lastUsed selection alone', () => {
            useAccountsStore.getState().setSelectedAccountId('bob')

            useAccountsStore.getState().applyLaunchAccountPreference()

            expect(useAccountsStore.getState().selectedAccountId).toBe('bob')
        })

        test('applyLaunchAccountPreference ignores a pin that no longer resolves', () => {
            useAccountsStore.setState({
                launchAccountMode: 'specific',
                launchAccountId: 'ghost',
                selectedAccountId: 'alice',
            })

            useAccountsStore.getState().applyLaunchAccountPreference()

            expect(useAccountsStore.getState().selectedAccountId).toBe('alice')
        })
    })

    describe('v5 migration', () => {
        // Records in the fake chain's legacy shape: a top-level address, a
        // `keyPairId` marking a local key, authority beside them.
        const legacyRecords = () => [
            { id: 'a', name: 'Alpha', address: 'A-ADDR', keyPairId: 'k-a' },
            {
                id: 'h',
                address: 'H-ADDR',
                authority: 'AUTH',
                authorityByScope: { [toScopeKey(MAINNET_SCOPE)]: 'AUTH' },
                custody: TEST_CUSTODY.hardware,
            },
            { id: 'w', address: 'W-ADDR' },
            // Nothing the registered chain decodes.
            { id: 'undecodable', somethingElse: true },
        ]
        const legacyState = () => ({
            accounts: legacyRecords(),
            selectedAccountAddress: 'H-ADDR',
            sortMode: 'alphabeticalAsc',
            manualAccountOrder: ['W-ADDR', 'GONE-ADDR', 'A-ADDR', 'H-ADDR'],
            launchAccountMode: 'specific',
            launchAccountAddress: 'A-ADDR',
        })
        const PRE_RECORD = { enabledAt: 0, enabledBy: 'created' } as const
        const migratedAccounts: WalletAccount[] = [
            {
                id: 'a',
                name: 'Alpha',
                custody: { kind: 'local', seed: TEST_CUSTODY.local.seed },
                chains: {
                    algorand: {
                        address: 'A-ADDR',
                        keyPairId: 'k-a',
                        ...PRE_RECORD,
                    },
                },
            },
            {
                id: 'h',
                name: 'Ledger Account #1',
                custody: TEST_CUSTODY.hardware,
                chains: { algorand: { address: 'H-ADDR', ...PRE_RECORD } },
            },
            {
                id: 'w',
                name: 'W-ADDR',
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'W-ADDR', ...PRE_RECORD } },
            },
        ]
        const migratedState = {
            accounts: migratedAccounts,
            selectedAccountId: 'h',
            sortMode: 'alphabeticalAsc',
            manualAccountOrder: ['w', 'a', 'h'],
            launchAccountMode: 'specific',
            launchAccountId: 'a',
            stagedAuthorities: {
                scoped: {
                    [toScopeKey(MAINNET_SCOPE)]: { 'H-ADDR': 'AUTH' },
                },
                unscoped: {},
            },
        }

        test.each([2, 3, 4])(
            'decodes every v%s record through the registered chain, keyed by id',
            async version => {
                const { migrateAccountsState } = await import('../store')
                const records = legacyRecords()

                const migrated = migrateAccountsState(
                    { ...legacyState(), accounts: records },
                    version,
                )

                expect(migrated).toStrictEqual({
                    ...migratedState,
                    preservedRecords: [
                        {
                            raw: JSON.stringify(records[3]),
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                    ],
                })
                for (const record of records) {
                    expect(
                        fake.adapter.decodeLegacyRecord,
                    ).toHaveBeenCalledWith(record)
                }
                expect(fake.adapter.decodeLegacyAuthority).toHaveBeenCalledWith(
                    records[1],
                )
            },
        )

        test("files the authority the chain decodes from each record under the record's address", async () => {
            const { migrateAccountsState } = await import('../store')

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    accounts: [
                        {
                            id: 'm',
                            address: 'M-ADDR',
                            authorityByScope: {
                                [toScopeKey(TESTNET_SCOPE)]: 'T',
                            },
                        },
                        { id: 's', address: 'S-ADDR', authority: 'S' },
                        // Dropped with its record: no chain entry to file it under.
                        { id: 'x', authority: 'X' },
                    ],
                },
                3,
            )

            for (const migratedAccount of migrated.accounts) {
                expect(migratedAccount).not.toHaveProperty('authority')
                expect(migratedAccount).not.toHaveProperty('authorityByScope')
            }
            expect(migrated.stagedAuthorities).toEqual({
                scoped: { [toScopeKey(TESTNET_SCOPE)]: { 'M-ADDR': 'T' } },
                unscoped: { 'S-ADDR': 'S' },
            })
        })

        test('keeps the authority maps a v4 payload persisted, its entries winning over the record fields', async () => {
            const { migrateAccountsState } = await import('../store')
            const held = {
                [toScopeKey(MAINNET_SCOPE)]: {
                    'H-ADDR': 'HELD',
                    'W-ADDR': 'W',
                },
            }

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    authorities: held,
                    unscopedAuthorities: { 'A-ADDR': 'U' },
                },
                4,
            )

            expect(migrated.stagedAuthorities).toEqual({
                scoped: held,
                unscoped: { 'A-ADDR': 'U' },
            })
            expect(migrated).not.toHaveProperty('authorities')
            expect(migrated).not.toHaveProperty('unscopedAuthorities')
        })

        test('keeps a record no adapter decodes when it already holds only custody and chain entries', async () => {
            const { migrateAccountsState } = await import('../store')
            const current = {
                id: 'e',
                custody: { kind: 'local', seed: null },
                chains: { ethereum: { address: '0xabc', keyPairId: 'raw' } },
            }

            const { accounts } = migrateAccountsState(
                { ...legacyState(), accounts: [current] },
                4,
            )

            expect(accounts).toStrictEqual([
                {
                    ...current,
                    name: '0xabc',
                    chains: {
                        ethereum: {
                            address: '0xabc',
                            keyPairId: 'raw',
                            ...PRE_RECORD,
                        },
                    },
                },
            ])
        })

        test('leaves no legacy key on the migrated accounts or state', async () => {
            const { migrateAccountsState } = await import('../store')

            const migrated = migrateAccountsState(legacyState(), 3)

            for (const key of [
                'selectedAccountAddress',
                'launchAccountAddress',
            ]) {
                expect(migrated).not.toHaveProperty(key)
            }
            for (const migratedAccount of migrated.accounts) {
                for (const key of [
                    'address',
                    'keyPairId',
                    'type',
                    'hardwareDetails',
                    'hdWalletDetails',
                    'multisigDetails',
                ]) {
                    expect(migratedAccount).not.toHaveProperty(key)
                }
            }
        })

        test('decodes v0 and v1 records from their legacy fields, ignoring a stored custody', async () => {
            const { migrateAccountsState } = await import('../store')
            const v1Records = legacyRecords().map(record => ({
                ...record,
                custody: { kind: 'watch' },
                chains: { algorand: { address: 'STALE' } },
                provenance: { kind: 'stale' },
            }))

            for (const version of [0, 1]) {
                const { accounts } = migrateAccountsState(
                    { ...legacyState(), accounts: structuredClone(v1Records) },
                    version,
                )

                // The hardware custody record `h` stored is dropped: it
                // decodes as the address-only record it is underneath.
                expect(accounts.map(a => a.custody.kind)).toEqual([
                    'local',
                    'watch',
                    'watch',
                ])
                expect(accounts[1].chains).toEqual({
                    algorand: { address: 'H-ADDR', ...PRE_RECORD },
                })
            }
        })

        test.each([2, 3, 4])(
            'gives a v%s record persisted without an id one derived from its address, and keeps what pointed at it',
            async version => {
                const { migrateAccountsState } = await import('../store')

                const migrated = migrateAccountsState(
                    {
                        ...legacyState(),
                        accounts: [
                            ...legacyRecords(),
                            { address: 'NO-ID', keyPairId: 'k-n' },
                            { id: '', address: 'EMPTY-ID' },
                        ],
                        selectedAccountAddress: 'NO-ID',
                        manualAccountOrder: ['NO-ID', 'A-ADDR', 'EMPTY-ID'],
                        launchAccountAddress: 'EMPTY-ID',
                    },
                    version,
                )

                const noId = migrated.accounts.find(
                    a => a.chains.algorand?.address === 'NO-ID',
                )
                const emptyId = migrated.accounts.find(
                    a => a.chains.algorand?.address === 'EMPTY-ID',
                )
                expect(noId).toMatchObject({
                    custody: { kind: 'local' },
                    chains: { algorand: { keyPairId: 'k-n' } },
                })
                expect(noId?.id).toBe('legacy:algorand:NO-ID')
                expect(emptyId?.id).toBe('legacy:algorand:EMPTY-ID')
                expect(new Set(migrated.accounts.map(a => a.id)).size).toBe(
                    migrated.accounts.length,
                )
                expect(migrated.accounts.map(a => a.id)).not.toContain('')
                expect(migrated.selectedAccountId).toBe(noId?.id)
                expect(migrated.manualAccountOrder).toEqual([
                    noId?.id,
                    'a',
                    emptyId?.id,
                ])
                expect(migrated.launchAccountId).toBe(emptyId?.id)
                expect(migrated.launchAccountMode).toBe('specific')
            },
        )

        test('derives the same ids wherever it runs, and distinct ones for a repeated address', async () => {
            const { migrateAccountsState } = await import('../store')
            const payload = () => ({
                ...legacyState(),
                accounts: [
                    { address: 'TWICE', keyPairId: 'k-1' },
                    { address: 'TWICE' },
                    { id: 'legacy:algorand:TAKEN', address: 'OTHER' },
                    { address: 'TAKEN' },
                ],
            })

            const first = migrateAccountsState(payload(), 4)
            const second = migrateAccountsState(payload(), 4)

            expect(first.accounts.map(a => a.id)).toEqual([
                'legacy:algorand:TWICE',
                'legacy:algorand:TWICE:2',
                'legacy:algorand:TAKEN',
                'legacy:algorand:TAKEN:2',
            ])
            expect(second).toStrictEqual(first)
        })

        test('skips a chain adapter that decodes no legacy records', async () => {
            const { accountsChainAdapters } =
                await import('../../chain-adapter')
            accountsChainAdapters.reset()
            accountsChainAdapters.register({
                ...fake.adapter,
                decodeLegacyRecord: undefined,
            })
            const { migrateAccountsState } = await import('../store')
            const current = on('watch', 'current', {
                algorand: { address: 'CURRENT' },
            })

            const migrated = migrateAccountsState(
                {
                    ...legacyState(),
                    accounts: [...legacyRecords(), current],
                },
                4,
            )

            expect(migrated.accounts).toEqual([current])
        })

        test('falls back to lastUsed when the launch pin names no surviving account', async () => {
            const { migrateAccountsState } = await import('../store')

            const migrated = migrateAccountsState(
                { ...legacyState(), launchAccountAddress: 'GONE-ADDR' },
                3,
            )

            expect(migrated.launchAccountMode).toBe('lastUsed')
            expect(migrated.launchAccountId).toBeNull()
        })

        test('persisted v8 state is not migrated again', async () => {
            const { migrateAccountsState } = await import('../store')

            expect(migrateAccountsState(migratedState, 8)).toBe(migratedState)
        })

        test('stays at its defaults, and writes nothing back, until rehydrateAccountsStore runs', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)

            const module = await loadStore()

            expect(module.useAccountsStore.persist.hasHydrated()).toBe(false)
            expect(module.useAccountsStore.getState().accounts).toEqual([])
            expect(fake.adapter.decodeLegacyRecord).not.toHaveBeenCalled()
            expect(getProvider().keyValueStorage.getItem(STORE_KEY)).toBe(
                persisted,
            )

            await module.rehydrateAccountsStore()

            expect(module.useAccountsStore.persist.hasHydrated()).toBe(true)
            expect(module.useAccountsStore.getState()).toMatchObject(
                migratedState,
            )
        })

        test('drops a write made before hydration, then persists the migrated state', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
            const module = await loadStore()

            module.useAccountsStore.getState().setAccounts([])

            expect(getProvider().keyValueStorage.getItem(STORE_KEY)).toBe(
                persisted,
            )

            await module.rehydrateAccountsStore()

            const written = JSON.parse(
                getProvider().keyValueStorage.getItem(STORE_KEY) as string,
            )
            expect(written).toMatchObject({ version: 8, state: migratedState })

            const added = account('watch', 'NEW-ADDR')
            module.useAccountsStore
                .getState()
                .setAccounts([...migratedAccounts, added])

            expect(
                JSON.parse(
                    getProvider().keyValueStorage.getItem(STORE_KEY) as string,
                ).state.accounts,
            ).toContainEqual(added)
        })

        test('quarantines the payload, rather than letting the next write erase it, when the migration throws', async () => {
            const persisted = JSON.stringify({
                state: legacyState(),
                version: 3,
            })
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
            const module = await loadStore()
            vi.mocked(fake.adapter.decodeLegacyRecord!).mockImplementation(
                () => {
                    throw new Error('decoder broke')
                },
            )

            await module.rehydrateAccountsStore()
            module.useAccountsStore
                .getState()
                .setAccounts([account('watch', 'NEW-ADDR')])

            const { readQuarantinedStates } =
                await import('@perawallet/wallet-core-shared')
            expect(
                readQuarantinedStates(getProvider().keyValueStorage, STORE_KEY),
            ).toEqual([
                expect.objectContaining({
                    reason: 'migrate-failed',
                    raw: persisted,
                }),
            ])
        })

        test('hydrating a legacy payload twice yields identical state', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: legacyState(), version: 0 }),
            )

            const first = await loadStore()
            await first.rehydrateAccountsStore()
            const firstState = first.useAccountsStore.getState()

            const second = await loadStore()
            await second.rehydrateAccountsStore()

            expect(second.useAccountsStore.getState().accounts).toEqual(
                firstState.accounts,
            )
            expect(second.useAccountsStore.getState().selectedAccountId).toBe(
                firstState.selectedAccountId,
            )
            expect(second.useAccountsStore.getState().preservedRecords).toEqual(
                firstState.preservedRecords,
            )
        })

        describe('records the migration cannot carry over intact', () => {
            // The reporter's buffer lives in the shared package, which
            // `vi.resetModules` does not reload: earlier tests' events wait in it.
            beforeEach(async () => {
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                setMigrationOutcomeSink(() => {})
            })

            afterEach(async () => {
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                setMigrationOutcomeSink(null)
            })

            const decodable = {
                id: 'a',
                name: 'Alpha',
                address: 'A-ADDR',
                keyPairId: 'k-a',
            }
            const downgraded = {
                id: 'd',
                address: 'D-ADDR',
                keyPairId: 'k-d',
                downgrade: true,
            }
            const undecodable = { id: 'u', somethingElse: true }
            const payloadOf = (accounts: unknown[], version = 3) =>
                JSON.stringify({
                    state: {
                        accounts,
                        sortMode: 'manual',
                        manualAccountOrder: [],
                    },
                    version,
                })

            test('keeps the stored blob, both records and the counts, and surfaces the downgraded account', async () => {
                const persisted = payloadOf([
                    decodable,
                    downgraded,
                    undecodable,
                ])
                getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
                const module = await loadStore()
                const {
                    readSnapshot,
                    setMigrationOutcomeSink,
                    snapshotKeyFor,
                } = await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                const expectedRecords = [
                    {
                        raw: JSON.stringify(downgraded),
                        storedVersion: 3,
                        reason: 'downgraded',
                        accountId: 'd',
                    },
                    {
                        raw: JSON.stringify(undecodable),
                        storedVersion: 3,
                        reason: 'undecodable',
                    },
                ]
                const snapshot = readSnapshot(
                    getProvider().keyValueStorage,
                    snapshotKeyFor(STORE_KEY),
                )
                expect(snapshot).toMatchObject({
                    status: 'read',
                    value: { entries: { [STORE_KEY]: persisted } },
                })
                expect(
                    module.useAccountsStore.getState().preservedRecords,
                ).toEqual(expectedRecords)
                expect(
                    JSON.parse(
                        getProvider().keyValueStorage.getItem(
                            STORE_KEY,
                        ) as string,
                    ).state.preservedRecords,
                ).toEqual(expectedRecords)
                expect(
                    module.useAccountsStore
                        .getState()
                        .accounts.map(a => [a.id, a.custody.kind]),
                ).toEqual([
                    ['a', 'local'],
                    ['d', 'watch'],
                ])
                const { accountIdsNeedingAttention } =
                    await import('../preservedRecords')
                expect(
                    accountIdsNeedingAttention(
                        module.useAccountsStore.getState(),
                    ),
                ).toEqual(['d'])
                expect(
                    sink.mock.calls
                        .map(([event]) => event)
                        .filter(event => event.operation === 'run'),
                ).toEqual([
                    {
                        mechanism: 'persisted-store',
                        migrationId: 'accounts-store/v8',
                        operation: 'run',
                        outcome: 'applied',
                        counts: { seen: 3, downgraded: 1, failed: 1 },
                    },
                ])
            })

            test('keeps every record when none decodes', async () => {
                getProvider().keyValueStorage.setItem(
                    STORE_KEY,
                    payloadOf([undecodable, { id: 'v', other: 1 }]),
                )
                const module = await loadStore()
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                const state = module.useAccountsStore.getState()
                expect(state.accounts).toEqual([])
                expect(state.preservedRecords.map(r => r.reason)).toEqual([
                    'undecodable',
                    'undecodable',
                ])
                expect(sink).toHaveBeenCalledWith(
                    expect.objectContaining({
                        counts: { seen: 2, downgraded: 0, failed: 2 },
                    }),
                )
            })

            test.each([0, 1])(
                'keeps a v%s entry as it was persisted, custody fields included, and a null entry',
                async version => {
                    const stale = {
                        ...undecodable,
                        custody: { kind: 'watch' },
                        provenance: { kind: 'stale' },
                    }
                    getProvider().keyValueStorage.setItem(
                        STORE_KEY,
                        payloadOf([decodable, null, stale], version),
                    )
                    const module = await loadStore()

                    await module.rehydrateAccountsStore()

                    expect(
                        module.useAccountsStore.getState().preservedRecords,
                    ).toEqual([
                        {
                            raw: 'null',
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                        {
                            raw: JSON.stringify(stale),
                            storedVersion: version,
                            reason: 'undecodable',
                        },
                    ])
                    expect(
                        module.useAccountsStore
                            .getState()
                            .accounts.map(a => a.id),
                    ).toEqual(['a'])
                },
            )

            test('carries the preserved records through a later migration of the same store', async () => {
                const preserved = {
                    raw: JSON.stringify(undecodable),
                    storedVersion: 3,
                    reason: 'undecodable',
                }
                getProvider().keyValueStorage.setItem(
                    STORE_KEY,
                    JSON.stringify({
                        state: {
                            accounts: [],
                            preservedRecords: [preserved],
                        },
                        version: 6,
                    }),
                )
                const module = await loadStore()
                const { setMigrationOutcomeSink } =
                    await import('@perawallet/wallet-core-shared')
                const sink = vi.fn()
                setMigrationOutcomeSink(sink)

                await module.rehydrateAccountsStore()

                expect(
                    module.useAccountsStore.getState().preservedRecords,
                ).toEqual([preserved])
                expect(sink).toHaveBeenCalledWith(
                    expect.objectContaining({
                        counts: { seen: 0, downgraded: 0, failed: 0 },
                    }),
                )
            })
        })
    })

    describe('a failed hydration', () => {
        afterEach(() => {
            vi.restoreAllMocks()
        })

        const heldAccount = {
            id: 'held',
            name: 'Held',
            custody: { kind: 'watch' },
            chains: {
                algorand: {
                    address: 'HELD-ADDR',
                    enabledAt: 0,
                    enabledBy: 'created',
                },
            },
        }
        const persisted = JSON.stringify({
            state: {
                accounts: [heldAccount],
                selectedAccountId: 'held',
                sortMode: 'manual',
                manualAccountOrder: ['held'],
                launchAccountMode: 'lastUsed',
                launchAccountId: null,
            },
            version: 8,
        })
        let isReadable: boolean
        const loadUnreadable = async () => {
            const kv = getProvider().keyValueStorage
            kv.setItem(STORE_KEY, persisted)
            isReadable = false
            const read = kv.getItem
            vi.spyOn(kv, 'getItem').mockImplementation(key => {
                if (key === STORE_KEY && !isReadable) {
                    throw new Error('locked')
                }
                return read(key)
            })
            const module = await loadStore()
            const errors = await import('../../errors')
            await module.rehydrateAccountsStore()
            return { module, errors, kv }
        }

        test('refuses to add an account, leaving the state and the stored blob untouched', async () => {
            const { module, errors, kv } = await loadUnreadable()
            const setItem = vi.spyOn(kv, 'setItem')

            expect(module.isAccountsStoreWriteBlocked()).toBe(true)
            expect(() =>
                module.useAccountsStore
                    .getState()
                    .addAccount(account('watch', 'NEW-ADDR')),
            ).toThrow(errors.AccountsStorageUnavailableError)
            expect(() =>
                module.useAccountsStore
                    .getState()
                    .addAccounts([account('watch', 'NEW-ADDR')]),
            ).toThrow(errors.AccountsStorageUnavailableError)
            expect(module.useAccountsStore.getState().accounts).toEqual([])
            expect(setItem).not.toHaveBeenCalled()
            isReadable = true
            expect(kv.getItem(STORE_KEY)).toBe(persisted)
        })

        test('still lets a list shrink or reorder', async () => {
            const { module } = await loadUnreadable()
            const existing = account('watch', 'OLD-ADDR')
            module.useAccountsStore.setState({ accounts: [existing] })

            module.useAccountsStore.getState().setAccounts([])

            expect(module.useAccountsStore.getState().accounts).toEqual([])
        })

        test('ensureAccountsWritable retries the read, brings the accounts back, and lets the next add persist', async () => {
            const { module, kv } = await loadUnreadable()
            isReadable = true

            await module.ensureAccountsWritable()

            expect(module.isAccountsStoreWriteBlocked()).toBe(false)
            expect(
                module.useAccountsStore.getState().accounts.map(a => a.id),
            ).toEqual(['held'])
            const added = account('watch', 'NEW-ADDR')
            module.useAccountsStore.getState().addAccount(added)
            expect(
                JSON.parse(kv.getItem(STORE_KEY) as string).state.accounts,
            ).toEqual([
                expect.objectContaining({ id: 'held' }),
                expect.objectContaining({ id: added.id }),
            ])
        })

        test('ensureAccountsWritable rejects when the retry cannot read either', async () => {
            const { module, errors } = await loadUnreadable()

            await expect(
                module.ensureAccountsWritable(),
            ).rejects.toBeInstanceOf(errors.AccountsStorageUnavailableError)
            expect(module.isAccountsStoreWriteBlocked()).toBe(true)
        })

        test('is untrusted for deletion before hydration and after an unreadable load, trusted once a read succeeds', async () => {
            const kv = getProvider().keyValueStorage
            kv.setItem(STORE_KEY, persisted)
            isReadable = false
            const read = kv.getItem
            vi.spyOn(kv, 'getItem').mockImplementation(key => {
                if (key === STORE_KEY && !isReadable) {
                    throw new Error('locked')
                }
                return read(key)
            })
            const module = await loadStore()
            expect(module.isAccountsStoreTrustedForDeletion()).toBe(false)

            await module.rehydrateAccountsStore()
            expect(module.useAccountsStore.persist.hasHydrated()).toBe(true)
            expect(module.isAccountsStoreTrustedForDeletion()).toBe(false)

            isReadable = true
            await module.ensureAccountsWritable()
            expect(module.isAccountsStoreTrustedForDeletion()).toBe(true)
        })

        test('ensureAccountsWritable resolves at once when nothing failed', async () => {
            getProvider().keyValueStorage.setItem(STORE_KEY, persisted)
            const module = await loadStore()
            await module.rehydrateAccountsStore()

            await expect(
                module.ensureAccountsWritable(),
            ).resolves.toBeUndefined()
        })

        test('is blocked by a hydration whose migrated state could not be written back', async () => {
            const kv = getProvider().keyValueStorage
            kv.setItem(
                STORE_KEY,
                JSON.stringify({ state: { accounts: [] }, version: 6 }),
            )
            const write = kv.setItem
            vi.spyOn(kv, 'setItem').mockImplementation((key, value) => {
                if (key === STORE_KEY) throw new Error('disk full')
                return write(key, value)
            })
            const module = await loadStore()

            await module.rehydrateAccountsStore()

            expect(module.isAccountsStoreWriteBlocked()).toBe(true)
        })
    })

    describe('v6 migration', () => {
        const v5State = () => ({
            accounts: [
                {
                    id: 'hd',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD-ALGO', keyPairId: 'k-hd' },
                        ethereum: { address: '0xhd', keyPairId: 'k-hd-eth' },
                    },
                },
                {
                    id: 'w',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'W-ADDR' } },
                },
            ],
            selectedAccountId: 'hd',
            sortMode: 'manual',
            manualAccountOrder: ['hd', 'w'],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
        })
        const stampedAccounts = [
            {
                id: 'hd',
                name: 'Account #1',
                custody: TEST_CUSTODY.hd,
                chains: {
                    algorand: {
                        address: 'HD-ALGO',
                        keyPairId: 'k-hd',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                    ethereum: {
                        address: '0xhd',
                        keyPairId: 'k-hd-eth',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
            {
                id: 'w',
                name: 'W-ADDR',
                custody: { kind: 'watch' },
                chains: {
                    algorand: {
                        address: 'W-ADDR',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
        ]

        test('records every entry persisted at v5 as enabled at creation, keeping the rest of the state', async () => {
            const { migrateAccountsState } = await import('../store')

            expect(migrateAccountsState(v5State(), 5)).toStrictEqual({
                ...v5State(),
                accounts: stampedAccounts,
            })
        })

        test('writes the same record on every run', async () => {
            const { migrateAccountsState } = await import('../store')

            expect(migrateAccountsState(v5State(), 5)).toStrictEqual(
                migrateAccountsState(v5State(), 5),
            )
        })

        test('keeps every entry enabled across two cold starts with no sync in between', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v5State(), version: 5 }),
            )

            const first = await loadStore()
            await first.rehydrateAccountsStore()
            expect(first.useAccountsStore.getState().accounts).toStrictEqual(
                stampedAccounts,
            )

            const second = await loadStore()
            await second.rehydrateAccountsStore()

            expect(second.useAccountsStore.getState().accounts).toStrictEqual(
                stampedAccounts,
            )
            expect(
                JSON.parse(
                    getProvider().keyValueStorage.getItem(STORE_KEY) as string,
                ),
            ).toMatchObject({
                version: 8,
                state: { accounts: stampedAccounts },
            })
        })
    })
    describe('v7 migration', () => {
        const v6State = () => ({
            accounts: [
                {
                    id: 'named',
                    name: 'Account #3',
                    custody: { kind: 'watch' },
                    chains: { algorand: { address: 'N-ADDR' } },
                },
                {
                    id: 'hd',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD-ALGO', keyPairId: 'k-hd' },
                    },
                },
                {
                    id: 'ledger',
                    custody: TEST_CUSTODY.hardware,
                    chains: { algorand: { address: 'L-ADDR' } },
                },
                {
                    id: 'address-named-hd',
                    name: 'HD2-ALGO',
                    custody: TEST_CUSTODY.hd,
                    chains: {
                        algorand: { address: 'HD2-ALGO', keyPairId: 'k-hd2' },
                    },
                },
                {
                    id: 'blank',
                    name: '',
                    custody: { kind: 'watch' },
                    chains: {
                        ethereum: { address: '0xblank' },
                        algorand: { address: 'B-ADDR' },
                    },
                },
                {
                    id: 'shared',
                    custody: { kind: 'multisig' },
                    chains: { algorand: { address: 'S-ADDR' } },
                },
            ],
            selectedAccountId: 'named',
            sortMode: 'manual',
            manualAccountOrder: ['named', 'hd', 'ledger'],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
        })

        test('stores the name each unnamed account showed, keeps every given name and the rest of the state', async () => {
            const { migrateAccountsState } = await import('../store')

            const migrated = migrateAccountsState(v6State(), 6)

            const before = v6State().accounts
            expect(migrated).toStrictEqual({
                ...v6State(),
                accounts: [
                    before[0],
                    { ...before[1], name: 'Account #4' },
                    { ...before[2], name: 'Ledger Account #1' },
                    before[3],
                    { ...before[4], name: 'B-ADDR' },
                    { ...before[5], name: 'S-ADDR' },
                ],
            })
        })

        test('writes the same names on every run', async () => {
            const { migrateAccountsState } = await import('../store')

            expect(migrateAccountsState(v6State(), 6)).toStrictEqual(
                migrateAccountsState(v6State(), 6),
            )
        })
    })

    describe('v8 migration', () => {
        const v7State = (
            maps: {
                authorities?: Record<string, Record<string, string>>
                unscopedAuthorities?: Record<string, string>
            } = {},
        ) => ({
            accounts: [account('watch', 'A-ADDR', { name: 'Alpha' })],
            selectedAccountId: null,
            sortMode: 'manual',
            manualAccountOrder: [],
            launchAccountMode: 'lastUsed',
            launchAccountId: null,
            ...maps,
        })
        const maps = {
            authorities: { [toScopeKey(TESTNET_SCOPE)]: { 'A-ADDR': 'T' } },
            unscopedAuthorities: { 'A-ADDR': 'U' },
        }
        const staged = {
            scoped: maps.authorities,
            unscoped: maps.unscopedAuthorities,
        }
        const persistedState = () =>
            JSON.parse(
                getProvider().keyValueStorage.getItem(STORE_KEY) as string,
            ).state

        test('moves both maps into one staged field, keeping the rest', async () => {
            const { migrateAccountsState } = await import('../store')
            const before = v7State(maps)

            expect(migrateAccountsState(before, 7)).toStrictEqual({
                ...v7State(),
                accounts: before.accounts,
                stagedAuthorities: staged,
            })
        })

        test.each([
            ['absent', {}],
            ['empty', { authorities: {}, unscopedAuthorities: {} }],
            [
                'holding an empty scope',
                { authorities: { [toScopeKey(TESTNET_SCOPE)]: {} } },
            ],
        ])('stages nothing when the maps are %s', async (_, empty) => {
            const { migrateAccountsState } = await import('../store')

            const migrated = migrateAccountsState(v7State(empty), 7)

            expect(migrated).not.toHaveProperty('stagedAuthorities')
            expect(migrated).not.toHaveProperty('authorities')
            expect(migrated).not.toHaveProperty('unscopedAuthorities')
        })

        test('persists the staged field and neither map', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v7State(maps), version: 7 }),
            )
            const module = await loadStore()

            await module.rehydrateAccountsStore()

            expect(persistedState().stagedAuthorities).toEqual(staged)
            expect(persistedState()).not.toHaveProperty('authorities')
            expect(persistedState()).not.toHaveProperty('unscopedAuthorities')
        })

        test('loses the staged field on reset', async () => {
            getProvider().keyValueStorage.setItem(
                STORE_KEY,
                JSON.stringify({ state: v7State(maps), version: 7 }),
            )
            const module = await loadStore()
            await module.rehydrateAccountsStore()

            module.useAccountsStore.getState().resetState()

            expect(
                module.useAccountsStore.getState().stagedAuthorities,
            ).toBeUndefined()
            expect(persistedState()).not.toHaveProperty('stagedAuthorities')
        })
    })
})
