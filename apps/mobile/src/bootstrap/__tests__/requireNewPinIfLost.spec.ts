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

import { AppState } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
    PIN_RECORD_KEY_ID,
    useSecurityStore,
} from '@perawallet/wallet-core-security'
import { getProvider } from '@perawallet/wallet-extension-provider'

const {
    mayHaveLostKeyMaterial,
    isKeyMaterialDamaged,
    hasSecret,
    removeSecret,
    forgetKeystoreDamage,
    isMoreThanDeviceSecretSealed,
    isAccountsStoreTrustedForDeletion,
    accountsState,
} = vi.hoisted(() => ({
    mayHaveLostKeyMaterial: vi.fn(),
    isKeyMaterialDamaged: vi.fn(),
    hasSecret: vi.fn(),
    removeSecret: vi.fn(),
    forgetKeystoreDamage: vi.fn(),
    isMoreThanDeviceSecretSealed: vi.fn(),
    isAccountsStoreTrustedForDeletion: vi.fn(),
    accountsState: vi.fn(),
}))

vi.mock('@perawallet/wallet-core-accounts', async importOriginal => ({
    ...(await importOriginal<object>()),
    isAccountsStoreTrustedForDeletion,
    useAccountsStore: { getState: accountsState },
}))

vi.mock('@perawallet/wallet-extension-provider', async importOriginal => ({
    ...(await importOriginal<object>()),
    mayHaveLostKeyMaterial,
    isKeyMaterialDamaged,
    forgetKeystoreDamage,
    isMoreThanDeviceSecretSealed,
}))

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<object>()),
    hasSecret,
    removeSecret,
}))

import { requireNewPinIfLost } from '../requireNewPinIfLost'

const confirmDeviceOwner = () =>
    vi.mocked(getProvider().biometrics.confirmDeviceOwner)
const pinImport = () => useSecurityStore.getState().legacyPinImport

describe('requireNewPinIfLost', () => {
    beforeEach(() => {
        useSecurityStore.getState().resetState()
        forgetKeystoreDamage.mockClear()
        confirmDeviceOwner().mockReset().mockResolvedValue('confirmed')
        mayHaveLostKeyMaterial.mockReturnValue(true)
        isKeyMaterialDamaged.mockResolvedValue(false)
        hasSecret.mockReturnValue(false)
        removeSecret.mockReset()
        isMoreThanDeviceSecretSealed.mockReturnValue(true)
        isAccountsStoreTrustedForDeletion.mockReturnValue(true)
        accountsState.mockReturnValue({ accounts: [], preservedRecords: [] })
        AppState.currentState = 'active'
    })

    it.each(['confirmed', 'no-passcode'] as const)(
        'owes a new PIN once the owner check says %s, and keeps the damage note',
        async owner => {
            confirmDeviceOwner().mockResolvedValue(owner)

            await requireNewPinIfLost()

            expect(mayHaveLostKeyMaterial).toHaveBeenCalledWith(
                PIN_RECORD_KEY_ID,
            )
            expect(pinImport()).toBe('owed')
            expect(forgetKeystoreDamage).not.toHaveBeenCalled()
        },
    )

    it.each(['cancelled', 'failed'] as const)(
        'stops the launch when the owner check is %s',
        async owner => {
            confirmDeviceOwner().mockResolvedValue(owner)

            await expect(requireNewPinIfLost()).rejects.toThrow(owner)

            expect(pinImport()).toBeNull()
        },
    )

    it('skips the owner check, but not the PIN, with nothing to protect', async () => {
        isMoreThanDeviceSecretSealed.mockReturnValue(false)

        await requireNewPinIfLost()

        expect(confirmDeviceOwner()).not.toHaveBeenCalled()
        expect(pinImport()).toBe('owed')
    })

    it.each([
        ['the accounts cannot be read', false, [], []],
        ['an account is left', true, [{}], []],
        ['a preserved record is left', true, [], [{}]],
    ])(
        'still checks the owner without a sealed key when %s',
        async (_, isTrusted, accounts, preservedRecords) => {
            isMoreThanDeviceSecretSealed.mockReturnValue(false)
            isAccountsStoreTrustedForDeletion.mockReturnValue(isTrusted)
            accountsState.mockReturnValue({ accounts, preservedRecords })

            await requireNewPinIfLost()

            expect(confirmDeviceOwner()).toHaveBeenCalledOnce()
        },
    )

    it('asks only once the app is in the foreground', async () => {
        AppState.currentState = 'background'
        const remove = vi.fn()
        const listen = vi
            .spyOn(AppState, 'addEventListener')
            .mockReturnValue({ remove } as never)

        const required = requireNewPinIfLost()
        await vi.waitFor(() => expect(listen).toHaveBeenCalled())
        const [, onChange] = listen.mock.calls[0]
        onChange('inactive')
        expect(confirmDeviceOwner()).not.toHaveBeenCalled()
        onChange('active')
        await required

        expect(confirmDeviceOwner()).toHaveBeenCalledOnce()
        expect(remove).toHaveBeenCalledOnce()
        listen.mockRestore()
    })

    it('stops the launch when the request was not stored', async () => {
        const { storage } = useSecurityStore.persist.getOptions()
        const getItem = vi.spyOn(storage!, 'getItem').mockReturnValue(null)

        await expect(requireNewPinIfLost()).rejects.toThrow('not stored')

        getItem.mockRestore()
    })

    it('removes a PIN record that no longer opens, only after the owner check', async () => {
        mayHaveLostKeyMaterial.mockReturnValue(false)
        isKeyMaterialDamaged.mockResolvedValue(true)
        confirmDeviceOwner().mockResolvedValueOnce('cancelled')

        await expect(requireNewPinIfLost()).rejects.toThrow('cancelled')
        expect(removeSecret).not.toHaveBeenCalled()
        await requireNewPinIfLost()

        expect(removeSecret).toHaveBeenCalledExactlyOnceWith(PIN_RECORD_KEY_ID)
        expect(pinImport()).toBe('owed')
        expect(forgetKeystoreDamage).not.toHaveBeenCalled()
    })

    it('stops the launch when what is left of the PIN record stays', async () => {
        hasSecret.mockReturnValue(true)

        await expect(requireNewPinIfLost()).rejects.toThrow('not removed')
    })

    it('asks for nothing and forgets the damage while the record is there', async () => {
        mayHaveLostKeyMaterial.mockReturnValue(false)

        await requireNewPinIfLost()

        expect(confirmDeviceOwner()).not.toHaveBeenCalled()
        expect(pinImport()).toBeNull()
        expect(forgetKeystoreDamage).toHaveBeenCalledOnce()
    })
})
