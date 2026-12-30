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
import { MAINNET_SCOPE, TESTNET_SCOPE } from '../../__tests__/fakeAccountsChain'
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

    // The store reads the registry its own module graph imports, so both are
    // re-imported together after every reset.
    const loadStore = async () => {
        vi.resetModules()
        const { registerFakeAccountsChain } =
            await import('../../__tests__/fakeAccountsChain')
        registerFakeAccountsChain()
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
})
