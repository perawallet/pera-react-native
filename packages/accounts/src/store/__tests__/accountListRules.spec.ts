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

import { describe, test, expect, beforeEach } from 'vitest'
import {
    FAKE_CHAIN_ID,
    MAINNET_SCOPE,
    fakeAccountsChain,
    registerFakeAccountsChain,
} from '../../__tests__/fakeAccountsChain'
import {
    buildTestAccount,
    TEST_CUSTODY,
    testAccount,
    type TestCustody,
} from '../../__tests__/accountFactory'
import { accountsChainAdapters } from '../../chain-adapter'
import { AccountNotFoundError, DuplicateAccountError } from '../../errors'
import type {
    AccountChains,
    HardwareWalletAccount,
    HardwareWalletDetails,
    WalletAccount,
} from '../../models'
import {
    bindToHardware,
    blockingHolder,
    boundToDevice,
    chainAddressesOf,
    findAccountById,
    hasHardwareDetails,
    holdsAddressOn,
    resolveDuplicateAccounts,
    throwIfAddressHeld,
    withAccountOverWatch,
    withChainEntry,
} from '../accountListRules'

const account = (
    custody: TestCustody,
    address: string,
    overrides: Partial<WalletAccount> = {},
): WalletAccount => testAccount(custody, address, { id: address, ...overrides })

const on = (
    custody: TestCustody,
    id: string,
    chains: AccountChains,
    overrides: Partial<WalletAccount> = {},
): WalletAccount =>
    buildTestAccount(TEST_CUSTODY[custody], chains, { id, ...overrides })

const hardwareDetails: HardwareWalletDetails = {
    ...TEST_CUSTODY.hardware.device,
    accountIndex: 0,
}

const hardwareAccount = (
    id: string,
    chains: AccountChains,
): HardwareWalletAccount => on('hardware', id, chains) as HardwareWalletAccount

const idsOf = (accounts: readonly WalletAccount[]) => accounts.map(a => a.id)

const createId = () => 'fresh-id'

const deepFreeze = <T>(value: T): T => {
    if (typeof value === 'object' && value !== null) {
        Object.values(value).forEach(deepFreeze)
        Object.freeze(value)
    }
    return value
}

// A second chain that ranks duplicates the way the fake does.
beforeEach(() => {
    accountsChainAdapters.register({
        ...fakeAccountsChain().adapter,
        chainId: 'ethereum',
    })
})

describe('chainAddressesOf', () => {
    test('lists each address the account holds with its chain', () => {
        const held = on('watch', 'w', {
            algorand: { address: 'ALGO' },
            ethereum: { address: '0xETH' },
        })

        expect(chainAddressesOf(held)).toEqual([
            { chainId: 'algorand', address: 'ALGO' },
            { chainId: 'ethereum', address: '0xETH' },
        ])
    })
})

describe('resolveDuplicateAccounts', () => {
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

            expect(resolveDuplicateAccounts([loser, winner])).toEqual([winner])
            expect(resolveDuplicateAccounts([winner, loser])).toEqual([winner])
        },
    )

    test('places the surviving entry at the first occurrence position', () => {
        const first = account('local', 'FIRST')
        const watch = account('watch', 'DUPE', { id: 'watch' })
        const last = account('local', 'LAST')
        const hardware = account('hardware', 'DUPE', { id: 'hardware' })

        expect(
            resolveDuplicateAccounts([first, watch, last, hardware]),
        ).toEqual([first, hardware, last])
    })

    test('keeps the first occurrence when both entries rank equally', () => {
        const a1 = account('local', 'DUPE', { id: '1' })
        const a2 = account('local', 'DUPE', { id: '2' })

        expect(idsOf(resolveDuplicateAccounts([a1, a2]))).toEqual(['1'])
    })

    test('keeps the first occurrence on a chain that ranks no duplicates', () => {
        registerFakeAccountsChain({ duplicateRank: undefined })
        const watch = account('watch', 'DUPE', { id: 'watch' })
        const hardware = account('hardware', 'DUPE', { id: 'hardware' })

        expect(idsOf(resolveDuplicateAccounts([watch, hardware]))).toEqual([
            'watch',
        ])
    })

    test('returns a duplicate-free list unchanged and in order', () => {
        const accounts = [
            account('watch', 'A'),
            account('local', 'B'),
            account('explicit', 'C'),
        ]

        expect(resolveDuplicateAccounts(accounts)).toEqual(accounts)
    })

    test('collapses accounts sharing an address on a second chain, the higher rank in the first position', () => {
        const watch = on('watch', 'watch', {
            algorand: { address: 'WATCH' },
            ethereum: { address: '0xDUPE' },
        })
        const other = on('watch', 'other', { algorand: { address: 'OTHER' } })
        const hd = on('hd', 'hd', {
            algorand: { address: 'HD', keyPairId: 'kp-hd' },
            ethereum: { address: '0xDUPE', keyPairId: 'kp-hd-eth' },
        })

        expect(idsOf(resolveDuplicateAccounts([watch, other, hd]))).toEqual([
            'hd',
            'other',
        ])
    })

    test('the same address on two different chains is not a duplicate', () => {
        const onFake = on('watch', 'fake', { algorand: { address: 'SAME' } })
        const onOther = on('watch', 'other', { ethereum: { address: 'SAME' } })

        expect(idsOf(resolveDuplicateAccounts([onFake, onOther]))).toEqual([
            'fake',
            'other',
        ])
    })

    test('drops a later account holding an address the winner brought with it', () => {
        const watch = on('watch', 'watch', { algorand: { address: 'A' } })
        const hd = on('hd', 'hd', {
            algorand: { address: 'A', keyPairId: 'kp-hd' },
            ethereum: { address: '0xB', keyPairId: 'kp-hd-eth' },
        })
        const later = on('watch', 'later', { ethereum: { address: '0xB' } })

        expect(idsOf(resolveDuplicateAccounts([watch, hd, later]))).toEqual([
            'hd',
        ])
    })
})

describe('throwIfAddressHeld and holdsAddressOn', () => {
    const held = account('watch', 'ADDR', { id: 'holder' })

    test('match an address held on the same chain, naming the holder', () => {
        const added = account('local', 'ADDR', { id: 'added' })

        expect(() => throwIfAddressHeld(added, [held])).toThrow(
            DuplicateAccountError,
        )
        expect(() => throwIfAddressHeld(added, [held])).toThrow(
            'Account with address ADDR is already in the wallet as holder',
        )
        expect(holdsAddressOn([held], 'ADDR', FAKE_CHAIN_ID)).toBe(true)
    })

    test('ignore the same address on a different chain', () => {
        const added = on('watch', 'added', { ethereum: { address: 'ADDR' } })

        expect(() => throwIfAddressHeld(added, [held])).not.toThrow()
        expect(holdsAddressOn([held], 'ADDR', 'ethereum')).toBe(false)
    })
})

describe('blockingHolder', () => {
    test.each([undefined, false, true])(
        'a signing account blocks whether or not a watch account is replaced (%s)',
        replacesWatch => {
            const signer = account('local', 'ADDR')

            expect(
                blockingHolder([signer], MAINNET_SCOPE, 'ADDR', replacesWatch),
            ).toBe(signer)
        },
    )

    test.each([undefined, false])(
        'a watch account blocks when it is not being replaced (%s)',
        replacesWatch => {
            const watch = account('watch', 'ADDR')

            expect(
                blockingHolder([watch], MAINNET_SCOPE, 'ADDR', replacesWatch),
            ).toBe(watch)
        },
    )

    test('a watch account the caller replaces does not block', () => {
        expect(
            blockingHolder(
                [account('watch', 'ADDR')],
                MAINNET_SCOPE,
                'ADDR',
                true,
            ),
        ).toBeUndefined()
    })
})

describe('withAccountOverWatch', () => {
    test('takes the place and id of the watch account, and its name when it has none', () => {
        const watched = account('watch', 'DUPE', {
            id: 'watched',
            name: 'Cold',
        })
        const signer = account('local', 'DUPE', { id: 'signer', name: '' })

        const result = withAccountOverWatch(
            [account('watch', 'A'), watched, account('watch', 'B')],
            signer,
            createId,
        )

        expect(result.writtenId).toBe('watched')
        expect(idsOf(result.accounts)).toEqual(['A', 'watched', 'B'])
        expect(result.accounts[1]).toEqual({
            ...signer,
            id: 'watched',
            name: 'Cold',
        })
    })

    test("keeps the new account's own name over the watch account's", () => {
        const result = withAccountOverWatch(
            [account('watch', 'DUPE', { id: 'watched', name: 'Cold' })],
            account('local', 'DUPE', { id: 'signer', name: 'Mine' }),
            createId,
        )

        expect(result.accounts).toEqual([
            expect.objectContaining({ id: 'watched', name: 'Mine' }),
        ])
    })

    test('replaces an account with the same id', () => {
        const held = account('local', 'A', { name: 'Old' })
        const renamed = { ...held, name: 'New' }

        const result = withAccountOverWatch([held], renamed, createId)

        expect(result).toEqual({
            accounts: [renamed],
            writtenId: 'A',
            replacedIds: [],
        })
    })

    test('appends an account nothing watches', () => {
        const result = withAccountOverWatch(
            [account('watch', 'A')],
            account('local', 'B'),
            createId,
        )

        expect(result.writtenId).toBe('B')
        expect(idsOf(result.accounts)).toEqual(['A', 'B'])
    })

    test('throws when another account already signs for the address', () => {
        expect(() =>
            withAccountOverWatch(
                [account('local', 'DUPE', { id: 'held' })],
                account('local', 'DUPE', { id: 'late' }),
                createId,
            ),
        ).toThrow(DuplicateAccountError)
    })

    test('keeps the chains it does not take watched, in a new account after the written one', () => {
        const watched = on('watch', 'watched', {
            algorand: { address: 'DUPE' },
            ethereum: { address: '0xOTHER' },
        })

        const result = withAccountOverWatch(
            [watched, account('watch', 'B')],
            account('local', 'DUPE', { id: 'signer' }),
            createId,
        )

        expect(idsOf(result.accounts)).toEqual(['watched', 'fresh-id', 'B'])
        expect(Object.keys(result.accounts[0].chains)).toEqual(['algorand'])
        expect(result.accounts[1].chains).toEqual({
            ethereum: watched.chains.ethereum,
        })
        expect(result.accounts[1].custody).toEqual({ kind: 'watch' })
    })

    test('names the watch accounts that lose an address to an account already in the list, gone or not', () => {
        const held = on('hd', 'signer', {
            base: { address: '0xS', keyPairId: 'kp-base' },
        })
        const signer = on('hd', 'signer', {
            base: { address: '0xS', keyPairId: 'kp-base' },
            algorand: { address: 'A', keyPairId: 'kp' },
            ethereum: { address: '0xB', keyPairId: 'kp-eth' },
        })
        const first = on('watch', 'first', { algorand: { address: 'A' } })
        const second = on('watch', 'second', {
            algorand: { address: 'C' },
            ethereum: { address: '0xB' },
        })

        const result = withAccountOverWatch(
            [first, held, second],
            signer,
            createId,
        )

        expect(result.replacedIds).toEqual(['first', 'second'])
        expect(result.writtenId).toBe('signer')
        expect(idsOf(result.accounts)).toEqual(['signer', 'second'])
    })

    describe('when two watch accounts each hold one of its addresses', () => {
        const signer = on('hd', 'signer', {
            algorand: { address: 'A', keyPairId: 'kp' },
            ethereum: { address: '0xB', keyPairId: 'kp-eth' },
        })
        const first = on('watch', 'first', { algorand: { address: 'A' } })

        test('the first gives its place and id, and the second goes with nothing left', () => {
            const second = on('watch', 'second', {
                ethereum: { address: '0xB' },
            })

            const result = withAccountOverWatch(
                [first, second],
                signer,
                createId,
            )

            expect(idsOf(result.accounts)).toEqual(['first'])
            expect(result.writtenId).toBe('first')
            expect(result.replacedIds).toEqual(['second'])
        })

        test('the second keeps the chains it still watches', () => {
            const second = on('watch', 'second', {
                algorand: { address: 'C' },
                ethereum: { address: '0xB' },
            })

            const result = withAccountOverWatch(
                [first, second],
                signer,
                createId,
            )

            expect(idsOf(result.accounts)).toEqual(['first', 'second'])
            expect(result.accounts[1].chains).toEqual({
                algorand: second.chains.algorand,
            })
            expect(result.replacedIds).toEqual(['second'])
        })
    })
})

describe('bindToHardware', () => {
    const local = on(
        'local',
        'current',
        { algorand: { address: 'A', keyPairId: 'kp' } },
        { name: 'Mine' },
    )

    test('rebinds in place, keeping id, name, addresses and enablement, without the local keys', () => {
        const other = account('watch', 'B')

        const binding = bindToHardware(
            [local, other],
            local,
            { ...hardwareDetails, accountIndex: 3 },
            FAKE_CHAIN_ID,
            undefined,
        )

        expect(binding?.joinedId).toBeUndefined()
        expect(binding?.accounts).toStrictEqual([
            {
                id: 'current',
                name: 'Mine',
                custody: {
                    kind: 'hardware',
                    device: TEST_CUSTODY.hardware.device,
                    accountIndex: 3,
                },
                chains: {
                    algorand: {
                        address: 'A',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
            other,
        ])
    })

    test('joins a proven account, updating its device and removing the current one', () => {
        const holder = hardwareAccount('holder', {
            ethereum: { address: '0xH' },
        })

        const binding = bindToHardware(
            [local, holder],
            local,
            { ...hardwareDetails, deviceName: 'Nano S' },
            FAKE_CHAIN_ID,
            'holder',
        )

        expect(binding?.joinedId).toBe('holder')
        expect(binding?.accounts).toStrictEqual([
            {
                ...holder,
                custody: {
                    ...holder.custody,
                    device: {
                        ...TEST_CUSTODY.hardware.device,
                        deviceName: 'Nano S',
                    },
                },
                chains: {
                    ethereum: holder.chains.ethereum,
                    algorand: {
                        address: 'A',
                        enabledAt: 0,
                        enabledBy: 'created',
                    },
                },
            },
        ])
    })

    test('rebinds in place when the named account is not a join candidate', () => {
        const onSameChain = hardwareAccount('holder', {
            algorand: { address: 'H' },
        })

        const binding = bindToHardware(
            [local, onSameChain],
            local,
            hardwareDetails,
            FAKE_CHAIN_ID,
            'holder',
        )

        expect(binding?.joinedId).toBeUndefined()
        expect(idsOf(binding?.accounts ?? [])).toEqual(['current', 'holder'])
        expect(binding?.accounts[0].custody.kind).toBe('hardware')
    })

    test('returns nothing when the account has no entry on the chain', () => {
        expect(
            bindToHardware(
                [local],
                local,
                hardwareDetails,
                'ethereum',
                undefined,
            ),
        ).toBeUndefined()
    })
})

describe('boundToDevice and hasHardwareDetails', () => {
    const holder = hardwareAccount('holder', { algorand: { address: 'H' } })

    test('boundToDevice points the account at the device, keeping its index and chains', () => {
        const bound = boundToDevice(holder, {
            ...hardwareDetails,
            deviceId: 'device-2',
            accountIndex: 7,
        })

        expect(bound).toEqual({
            ...holder,
            custody: {
                ...holder.custody,
                device: {
                    ...TEST_CUSTODY.hardware.device,
                    deviceId: 'device-2',
                },
            },
        })
    })

    test('hasHardwareDetails is true for the same device and index', () => {
        expect(hasHardwareDetails(holder, { ...hardwareDetails })).toBe(true)
    })

    test.each([
        ['device id', { deviceId: 'device-2' }],
        ['account index', { accountIndex: 1 }],
    ])('hasHardwareDetails sees another %s', (_, change) => {
        expect(
            hasHardwareDetails(holder, { ...hardwareDetails, ...change }),
        ).toBe(false)
    })

    test('hasHardwareDetails sees a device field present on only one side', () => {
        const { deviceName: _, ...rest } = hardwareDetails
        const withoutName = rest as HardwareWalletDetails
        const unnamed: HardwareWalletAccount = {
            ...holder,
            custody: {
                ...holder.custody,
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'device-1',
                    transportType: 'ble',
                } as HardwareWalletDetails,
            },
        }

        expect(hasHardwareDetails(holder, withoutName)).toBe(false)
        expect(hasHardwareDetails(unnamed, hardwareDetails)).toBe(false)
    })
})

describe('findAccountById', () => {
    test('throws for an id no account has', () => {
        expect(() => findAccountById([account('watch', 'W')], 'gone')).toThrow(
            AccountNotFoundError,
        )
    })
})

describe('withChainEntry', () => {
    test('adds the entry to the named account alone', () => {
        const accounts = [account('watch', 'A'), account('watch', 'B')]

        const [first, second] = withChainEntry(accounts, 'A', {
            ethereum: { address: '0xETH' },
        })

        expect(first.chains.ethereum).toEqual({ address: '0xETH' })
        expect(first.chains[FAKE_CHAIN_ID]).toBe(
            accounts[0].chains[FAKE_CHAIN_ID],
        )
        expect(second).toBe(accounts[1])
    })
})

describe('the rules given a frozen list', () => {
    test('withAccountOverWatch and bindToHardware change nothing they are given', () => {
        const accounts = deepFreeze([
            on('watch', 'watched', {
                algorand: { address: 'DUPE' },
                ethereum: { address: '0xOTHER' },
            }),
            hardwareAccount('holder', { ethereum: { address: '0xH' } }),
            on('local', 'current', {
                algorand: { address: 'A', keyPairId: 'kp' },
            }),
        ])
        const signer = deepFreeze(account('local', 'DUPE', { id: 'signer' }))

        expect(() =>
            withAccountOverWatch(accounts, signer, createId),
        ).not.toThrow()
        for (const joinId of ['holder', undefined]) {
            expect(() =>
                bindToHardware(
                    accounts,
                    accounts[2],
                    deepFreeze({ ...hardwareDetails }),
                    FAKE_CHAIN_ID,
                    joinId,
                ),
            ).not.toThrow()
        }
    })
})
