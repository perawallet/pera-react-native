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

import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { HardwareWalletDetails } from '../../models'
import { DuplicateAccountError, InvalidChainAddressError } from '../../errors'
import { buildTestAccount, TEST_CUSTODY } from '../../__tests__/accountFactory'
import {
    ALGORAND,
    ALGORAND_ADDRESS,
    BASE,
    ETHEREUM,
    EVM_KEY_ADDRESS,
    registerChainFamilies,
} from '../../__tests__/chainFamilies'
import { useAccountsStore } from '../store'

const DEVICE: HardwareWalletDetails = {
    ...TEST_CUSTODY.hardware.device,
    accountIndex: 0,
}
const OTHER_ALGORAND_ADDRESS = 'B'.repeat(58)
const OTHER_EVM_ADDRESS = `0x${'e1'.repeat(20)}`

const ledgerOnAlgorand = (id = 'ledger', accountIndex = 0) =>
    buildTestAccount(
        { ...TEST_CUSTODY.hardware, accountIndex },
        { [ALGORAND]: { address: ALGORAND_ADDRESS } },
        { id, name: 'Ledger 1' },
    )

describe('addHardwareChainAccount', () => {
    const state = () => useAccountsStore.getState()

    beforeEach(() => {
        registerChainFamilies()
        state().resetState()
    })

    test("attaches the chain to the proven account at the device's position", () => {
        state().setAccounts([ledgerOnAlgorand()])

        const result = state().addHardwareChainAccount(
            DEVICE,
            ETHEREUM,
            EVM_KEY_ADDRESS.toUpperCase().replace('0X', '0x'),
            'Ledger 2',
            undefined,
            'ledger',
        )

        expect(state().accounts).toHaveLength(1)
        expect(result.id).toBe('ledger')
        expect(result.name).toBe('Ledger 1')
        expect(result.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
        expect(result.chains[ETHEREUM]).toEqual({
            address: EVM_KEY_ADDRESS,
            enabledAt: expect.any(Number),
            enabledBy: 'created',
        })
    })

    test("keeps an entry apart from the position's account until it is proven", () => {
        state().setAccounts([ledgerOnAlgorand()])

        const result = state().addHardwareChainAccount(
            DEVICE,
            ETHEREUM,
            EVM_KEY_ADDRESS,
            'Ledger 2',
        )

        expect(state().accounts).toHaveLength(2)
        expect(result.id).not.toBe('ledger')
        expect(result.custody).toMatchObject({
            kind: 'hardware',
            accountIndex: 0,
        })
        expect(state().accounts[0].chains[ETHEREUM]).toBeUndefined()
    })

    test('creates an account when the named account already holds the chain', () => {
        state().setAccounts([ledgerOnAlgorand()])

        const result = state().addHardwareChainAccount(
            DEVICE,
            ALGORAND,
            OTHER_ALGORAND_ADDRESS,
            'Ledger 2',
            undefined,
            'ledger',
        )

        expect(state().accounts).toHaveLength(2)
        expect(result.id).not.toBe('ledger')
        expect(state().accounts[0].chains[ALGORAND]?.address).toBe(
            ALGORAND_ADDRESS,
        )
    })

    test('creates a hardware account on the chain when the device position has none', () => {
        const result = state().addHardwareChainAccount(
            DEVICE,
            ETHEREUM,
            EVM_KEY_ADDRESS,
            'Ledger 1',
        )

        expect(state().accounts).toEqual([result])
        expect(result.name).toBe('Ledger 1')
        expect(result.custody).toEqual({
            kind: 'hardware',
            device: TEST_CUSTODY.hardware.device,
            accountIndex: 0,
        })
        expect(Object.keys(result.chains)).toEqual([ETHEREUM])
    })

    describe('over USB', () => {
        const USB_DEVICE: HardwareWalletDetails = {
            ...DEVICE,
            transportType: 'usb',
        }
        const usbLedger = (
            id: string,
            chains: Parameters<typeof buildTestAccount>[1],
            deviceId = 'usb-plug-1',
        ) =>
            buildTestAccount(
                {
                    ...TEST_CUSTODY.hardware,
                    device: { ...USB_DEVICE, deviceId },
                },
                chains,
                { id, name: 'Ledger 1' },
            )

        test('joins the proven USB account at the index', () => {
            state().setAccounts([
                usbLedger('usb-ledger', {
                    [ALGORAND]: { address: ALGORAND_ADDRESS },
                }),
            ])

            const result = state().addHardwareChainAccount(
                { ...USB_DEVICE, deviceId: 'replugged' },
                ETHEREUM,
                EVM_KEY_ADDRESS,
                undefined,
                undefined,
                'usb-ledger',
            )

            expect(state().accounts).toHaveLength(1)
            expect(result.id).toBe('usb-ledger')
            expect(result.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
            expect(result.chains[ETHEREUM]?.address).toBe(EVM_KEY_ADDRESS)
            expect(result.custody).toEqual({
                kind: 'hardware',
                device: {
                    manufacturer: 'ledger',
                    deviceId: 'replugged',
                    deviceName: USB_DEVICE.deviceName,
                    transportType: 'usb',
                },
                accountIndex: 0,
            })
        })

        test('keeps a USB import apart when no account is proven', () => {
            state().setAccounts([
                usbLedger('usb-ledger', {
                    [ALGORAND]: { address: ALGORAND_ADDRESS },
                }),
            ])

            const result = state().addHardwareChainAccount(
                { ...USB_DEVICE, deviceId: 'replugged' },
                ETHEREUM,
                EVM_KEY_ADDRESS,
            )

            expect(state().accounts).toHaveLength(2)
            expect(result.id).not.toBe('usb-ledger')
        })

        test('keeps two USB devices at one index apart', () => {
            const deviceB = usbLedger('usb-b', {
                [ETHEREUM]: { address: OTHER_EVM_ADDRESS },
            })
            state().setAccounts([
                usbLedger('usb-a', {
                    [ETHEREUM]: { address: EVM_KEY_ADDRESS },
                }),
                deviceB,
            ])

            state().addHardwareChainAccount(
                USB_DEVICE,
                BASE,
                EVM_KEY_ADDRESS,
                undefined,
                undefined,
                'usb-a',
            )

            const [a, b, ...rest] = state().accounts
            expect(rest).toEqual([])
            expect(a.id).toBe('usb-a')
            expect(a.chains[ETHEREUM]?.address).toBe(EVM_KEY_ADDRESS)
            expect(a.chains[BASE]?.address).toBe(EVM_KEY_ADDRESS)
            expect(b).toBe(deviceB)
        })

        test('returns the USB account already holding the address on the chain', () => {
            state().setAccounts([
                usbLedger('usb-ledger', {
                    [ETHEREUM]: { address: EVM_KEY_ADDRESS },
                }),
            ])
            const before = state().accounts[0]

            const result = state().addHardwareChainAccount(
                { ...USB_DEVICE, deviceId: 'replugged' },
                ETHEREUM,
                EVM_KEY_ADDRESS,
            )

            expect(result).toBe(before)
            expect(state().accounts).toEqual([before])
        })
    })

    test('keeps another account index of the same device apart', () => {
        state().setAccounts([ledgerOnAlgorand()])

        state().addHardwareChainAccount(
            { ...DEVICE, accountIndex: 1 },
            ETHEREUM,
            EVM_KEY_ADDRESS,
            undefined,
            undefined,
            'ledger',
        )

        expect(state().accounts).toHaveLength(2)
        expect(state().accounts[0].chains[ETHEREUM]).toBeUndefined()
    })

    test('returns the holder untouched when it already holds the address there', () => {
        state().setAccounts([ledgerOnAlgorand()])
        const before = state().accounts[0]

        const result = state().addHardwareChainAccount(
            DEVICE,
            ALGORAND,
            ALGORAND_ADDRESS,
        )

        expect(result).toBe(before)
        expect(state().accounts).toEqual([before])
    })

    test('creates an account for another seed at a position the wallet holds', () => {
        state().setAccounts([ledgerOnAlgorand()])

        const result = state().addHardwareChainAccount(
            DEVICE,
            ALGORAND,
            OTHER_ALGORAND_ADDRESS,
            'Ledger 2',
        )

        expect(state().accounts).toHaveLength(2)
        expect(result.id).not.toBe('ledger')
        expect(result.chains[ALGORAND]?.address).toBe(OTHER_ALGORAND_ADDRESS)
    })

    test("attaches to the position's account that agrees with the address, not another seed's", () => {
        const otherSeed = buildTestAccount(
            TEST_CUSTODY.hardware,
            { [ALGORAND]: { address: OTHER_ALGORAND_ADDRESS } },
            { id: 'other-seed' },
        )
        state().setAccounts([otherSeed, ledgerOnAlgorand()])

        const result = state().addHardwareChainAccount(
            DEVICE,
            ALGORAND,
            ALGORAND_ADDRESS,
        )

        expect(result.id).toBe('ledger')
        expect(state().accounts).toHaveLength(2)
    })

    test('refuses an address another account holds on the chain', () => {
        state().setAccounts([
            buildTestAccount(
                TEST_CUSTODY.watch,
                { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
                { id: 'watch' },
            ),
        ])

        expect(() =>
            state().addHardwareChainAccount(DEVICE, ETHEREUM, EVM_KEY_ADDRESS),
        ).toThrow(DuplicateAccountError)
        expect(state().accounts).toHaveLength(1)
    })

    test("refuses an address that isn't on the chain", () => {
        expect(() =>
            state().addHardwareChainAccount(DEVICE, ETHEREUM, ALGORAND_ADDRESS),
        ).toThrow(InvalidChainAddressError)
        expect(state().accounts).toEqual([])
    })
})

describe('a device position stays one account', () => {
    const state = () => useAccountsStore.getState()

    beforeEach(() => {
        registerChainFamilies()
        state().resetState()
    })

    // First in the list, so a selection that fell back instead of following a
    // join lands on it.
    const unrelatedAccount = () =>
        buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address: OTHER_EVM_ADDRESS } },
            { id: 'first' },
        )

    const seedWatchBesideLedger = () =>
        state().setAccounts([
            unrelatedAccount(),
            ledgerOnAlgorand(),
            buildTestAccount(
                TEST_CUSTODY.watch,
                { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
                { id: 'watch' },
            ),
        ])

    const joinWatchIntoLedger = () =>
        state().upgradeWatchAccountToHardware(
            'watch',
            DEVICE,
            ETHEREUM,
            'ledger',
        )

    test('moves a launch pin and the selection on an upgraded watch account to the account it joins', () => {
        seedWatchBesideLedger()
        state().setLaunchAccountPreference('specific', 'watch')
        state().setSelectedAccountId('watch')

        joinWatchIntoLedger()

        expect(state().launchAccountMode).toBe('specific')
        expect(state().launchAccountId).toBe('ledger')
        expect(state().selectedAccountId).toBe('ledger')
    })

    test('moves a launch pin and the selection on a rebound account to the account it joins', () => {
        const stale = buildTestAccount(
            {
                ...TEST_CUSTODY.hardware,
                device: { ...TEST_CUSTODY.hardware.device, deviceId: 'old' },
            },
            { [ALGORAND]: { address: ALGORAND_ADDRESS } },
            { id: 'stale' },
        )
        const current = buildTestAccount(
            TEST_CUSTODY.hardware,
            { [BASE]: { address: EVM_KEY_ADDRESS } },
            { id: 'current' },
        )
        state().setAccounts([unrelatedAccount(), stale, current])
        state().setLaunchAccountPreference('specific', 'stale')
        state().setSelectedAccountId('stale')

        state().updateHardwareDetails('stale', DEVICE, ALGORAND, 'current')

        expect(state().launchAccountMode).toBe('specific')
        expect(state().launchAccountId).toBe('current')
        expect(state().selectedAccountId).toBe('current')
    })

    test('keeps a launch pin and a selection on other accounts when an account is joined', () => {
        seedWatchBesideLedger()
        state().setLaunchAccountPreference('specific', 'ledger')
        state().setSelectedAccountId('first')

        joinWatchIntoLedger()

        expect(state().launchAccountMode).toBe('specific')
        expect(state().launchAccountId).toBe('ledger')
        expect(state().selectedAccountId).toBe('first')
    })

    test('leaves last used alone when the selected account is joined', () => {
        seedWatchBesideLedger()
        state().setSelectedAccountId('watch')

        joinWatchIntoLedger()

        expect(state().launchAccountMode).toBe('lastUsed')
        expect(state().launchAccountId).toBeNull()
        expect(state().selectedAccountId).toBe('ledger')
    })

    test('tells subscribers once about a join, with the pin and the selection already on the joined account', () => {
        seedWatchBesideLedger()
        state().setLaunchAccountPreference('specific', 'watch')
        state().setSelectedAccountId('watch')
        const listener = vi.fn()
        const unsubscribe = useAccountsStore.subscribe(listener)

        joinWatchIntoLedger()
        unsubscribe()

        expect(listener).toHaveBeenCalledOnce()
        expect(listener.mock.calls[0][0]).toMatchObject({
            launchAccountMode: 'specific',
            launchAccountId: 'ledger',
            selectedAccountId: 'ledger',
        })
    })

    test('goes back to last used when the account a pin moved to is removed', () => {
        seedWatchBesideLedger()
        state().setLaunchAccountPreference('specific', 'watch')
        joinWatchIntoLedger()
        expect(state().launchAccountId).toBe('ledger')

        state().setAccounts([unrelatedAccount()])

        expect(state().launchAccountMode).toBe('lastUsed')
        expect(state().launchAccountId).toBeNull()
    })

    test("folds an upgraded watch account into the device's account", () => {
        const watch = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'watch' },
        )
        state().setAccounts([ledgerOnAlgorand(), watch])
        state().setSelectedAccountId('watch')

        const upgraded = state().upgradeWatchAccountToHardware(
            'watch',
            DEVICE,
            ETHEREUM,
            'ledger',
        )

        expect(upgraded).toBe(true)
        const [only, ...rest] = state().accounts
        expect(rest).toEqual([])
        expect(only.id).toBe('ledger')
        expect(only.custody.kind).toBe('hardware')
        expect(only.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
        expect(only.chains[ETHEREUM]?.address).toBe(EVM_KEY_ADDRESS)
        expect(state().selectedAccountId).toBe('ledger')
        expect(state().manualAccountOrder).toEqual(['ledger'])
    })

    test("upgrades in place when the position's account isn't proven", () => {
        const watch = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'watch' },
        )
        state().setAccounts([ledgerOnAlgorand(), watch])

        expect(
            state().upgradeWatchAccountToHardware('watch', DEVICE, ETHEREUM),
        ).toBe(true)

        const [ledger, upgraded] = state().accounts
        expect(ledger.chains[ETHEREUM]).toBeUndefined()
        expect(upgraded.id).toBe('watch')
        expect(upgraded.custody.kind).toBe('hardware')
    })

    test("upgrades in place when the position's account holds another address on the chain", () => {
        const watch = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ALGORAND]: { address: OTHER_ALGORAND_ADDRESS } },
            { id: 'watch' },
        )
        state().setAccounts([ledgerOnAlgorand(), watch])

        expect(
            state().upgradeWatchAccountToHardware(
                'watch',
                DEVICE,
                ALGORAND,
                'ledger',
            ),
        ).toBe(true)

        const [ledger, upgraded] = state().accounts
        expect(ledger.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
        expect(upgraded.id).toBe('watch')
        expect(upgraded.custody.kind).toBe('hardware')
        expect(upgraded.chains[ALGORAND]?.address).toBe(OTHER_ALGORAND_ADDRESS)
    })

    test("rebinds in place, losing nothing, when the new position's account holds another address", () => {
        const stale = buildTestAccount(
            {
                ...TEST_CUSTODY.hardware,
                device: { ...TEST_CUSTODY.hardware.device, deviceId: 'old' },
            },
            { [ALGORAND]: { address: ALGORAND_ADDRESS } },
            { id: 'stale', name: 'Mine' },
        )
        const otherSeed = buildTestAccount(
            TEST_CUSTODY.hardware,
            { [ALGORAND]: { address: OTHER_ALGORAND_ADDRESS } },
            { id: 'other-seed' },
        )
        state().setAccounts([stale, otherSeed])

        state().updateHardwareDetails('stale', DEVICE, ALGORAND, 'other-seed')

        const rebound = state().accounts.find(a => a.id === 'stale')
        expect(state().accounts).toHaveLength(2)
        expect(rebound?.name).toBe('Mine')
        expect(rebound?.custody).toMatchObject({
            device: { deviceId: TEST_CUSTODY.hardware.device.deviceId },
        })
        expect(rebound?.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
    })

    test("folds a rebound account into the account already at the device's new id", () => {
        const stale = buildTestAccount(
            {
                ...TEST_CUSTODY.hardware,
                device: { ...TEST_CUSTODY.hardware.device, deviceId: 'old' },
            },
            { [ALGORAND]: { address: ALGORAND_ADDRESS } },
            { id: 'stale' },
        )
        const current = buildTestAccount(
            TEST_CUSTODY.hardware,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'current' },
        )
        state().setAccounts([stale, current])

        const updated = state().updateHardwareDetails(
            'stale',
            DEVICE,
            ALGORAND,
            'current',
        )

        expect(updated).toBe(true)
        expect(state().accounts).toHaveLength(1)
        expect(state().accounts[0].id).toBe('current')
        expect(state().accounts[0].chains[ALGORAND]?.address).toBe(
            ALGORAND_ADDRESS,
        )
        expect(state().accounts[0].chains[ETHEREUM]?.address).toBe(
            EVM_KEY_ADDRESS,
        )
    })

    test('joins the proven USB account when upgrading a watch account', () => {
        const usbDevice = {
            ...TEST_CUSTODY.hardware.device,
            transportType: 'usb' as const,
        }
        const usbLedger = buildTestAccount(
            { ...TEST_CUSTODY.hardware, device: usbDevice },
            { [ALGORAND]: { address: ALGORAND_ADDRESS } },
            { id: 'usb-ledger' },
        )
        const watch = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'watch' },
        )
        state().setAccounts([usbLedger, watch])
        state().setSelectedAccountId('watch')

        state().upgradeWatchAccountToHardware(
            'watch',
            { ...usbDevice, deviceId: 'replugged', accountIndex: 0 },
            ETHEREUM,
            'usb-ledger',
        )

        const [only, ...rest] = state().accounts
        expect(rest).toEqual([])
        expect(only.id).toBe('usb-ledger')
        expect(only.chains[ALGORAND]?.address).toBe(ALGORAND_ADDRESS)
        expect(only.chains[ETHEREUM]?.address).toBe(EVM_KEY_ADDRESS)
        expect(only.custody).toMatchObject({
            device: { deviceId: 'replugged', transportType: 'usb' },
        })
        expect(state().selectedAccountId).toBe('usb-ledger')
    })

    test("rebinds in place when the new position's account isn't proven", () => {
        const stale = buildTestAccount(
            {
                ...TEST_CUSTODY.hardware,
                device: { ...TEST_CUSTODY.hardware.device, deviceId: 'old' },
            },
            { [ALGORAND]: { address: ALGORAND_ADDRESS } },
            { id: 'stale' },
        )
        const current = buildTestAccount(
            TEST_CUSTODY.hardware,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'current' },
        )
        state().setAccounts([stale, current])

        expect(state().updateHardwareDetails('stale', DEVICE, ALGORAND)).toBe(
            true,
        )

        expect(state().accounts.map(({ id }) => id)).toEqual([
            'stale',
            'current',
        ])
        expect(state().accounts[0].custody).toMatchObject({
            device: { deviceId: TEST_CUSTODY.hardware.device.deviceId },
        })
        expect(state().accounts[1].chains[ALGORAND]).toBeUndefined()
    })

    test('refuses to bind on a chain the account holds no entry on', () => {
        const watch = buildTestAccount(
            TEST_CUSTODY.watch,
            { [ETHEREUM]: { address: EVM_KEY_ADDRESS } },
            { id: 'watch' },
        )
        state().setAccounts([watch])

        expect(
            state().upgradeWatchAccountToHardware('watch', DEVICE, ALGORAND),
        ).toBe(false)
        expect(state().accounts).toEqual([watch])
    })
})
