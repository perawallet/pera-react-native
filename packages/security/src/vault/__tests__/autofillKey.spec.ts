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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fastArgon2idDerive } from '../../__tests__/fastArgon2'
import { AutofillKeyMissingError, VaultUnreadableError } from '../errors'
import { openKey } from '../slotCrypto'
import { getHardwareSecret } from '../hardwareSecret'
import { dropMasterKey } from '../sessionMasterKey'
import { readSlotFile, writeSlotFile } from '../slotFile'
import {
    createVault,
    destroyVault,
    ensureAutofillKey,
    getAutofillKeyCopy,
    replaceVault,
    setPinSlot,
} from '../vault'

vi.mock('@perawallet/wallet-core-kms', async importOriginal => ({
    ...(await importOriginal<typeof import('@perawallet/wallet-core-kms')>()),
    argon2idDerive: fastArgon2idDerive,
}))

const masterKey = () => new Uint8Array(32).fill(4)

describe('autofill key', () => {
    beforeEach(async () => {
        await destroyVault()
        await createVault(masterKey())
    })

    it('is missing until ensured', async () => {
        expect(readSlotFile()!.autofill).toBeNull()
        await expect(getAutofillKeyCopy()).rejects.toBeInstanceOf(
            AutofillKeyMissingError,
        )
        await expect(getAutofillKeyCopy()).rejects.toMatchObject({
            metadata: { reportCode: 'vault.autofill-key-missing' },
        })
    })

    it('creates a 32-byte key sealed with the hardware secret, not the master key', async () => {
        await ensureAutofillKey()

        const sealed = readSlotFile()!.autofill!
        const hardwareSecret = await getHardwareSecret()
        const opened = await openKey(hardwareSecret, sealed)
        expect(opened).toHaveLength(32)
        expect(opened).not.toEqual(masterKey())
        expect(await getAutofillKeyCopy()).toEqual(opened)
    })

    it('keeps the existing key when ensured again', async () => {
        await ensureAutofillKey()
        const first = readSlotFile()!.autofill

        await ensureAutofillKey()

        expect(readSlotFile()!.autofill).toEqual(first)
    })

    it('opens while the vault is locked', async () => {
        await ensureAutofillKey()
        const unlocked = await getAutofillKeyCopy()
        await setPinSlot('123456')
        dropMasterKey()

        expect(await getAutofillKeyCopy()).toEqual(unlocked)
    })

    it('hands out a fresh copy each call', async () => {
        await ensureAutofillKey()
        const first = await getAutofillKeyCopy()
        const expected = Uint8Array.from(first)
        first.fill(0)

        expect(await getAutofillKeyCopy()).toEqual(expected)
    })

    it('refuses a slot that will not open rather than minting a new key', async () => {
        await ensureAutofillKey()
        const file = readSlotFile()!
        writeSlotFile({
            ...file,
            autofill: { ...file.autofill!, content: 'AAAA' },
        })

        await expect(getAutofillKeyCopy()).rejects.toBeInstanceOf(
            VaultUnreadableError,
        )
        await ensureAutofillKey()
        expect(readSlotFile()!.autofill!.content).toBe('AAAA')
    })

    it('survives a vault replaced around a new master key', async () => {
        await ensureAutofillKey()
        const autofillKey = await getAutofillKeyCopy()

        await replaceVault(new Uint8Array(32).fill(6))

        expect(await getAutofillKeyCopy()).toEqual(autofillKey)
    })

    it('refuses to replace a vault that has a PIN slot', async () => {
        await setPinSlot('123456')
        const before = readSlotFile()

        await expect(replaceVault(new Uint8Array(32).fill(6))).rejects.toThrow()
        expect(readSlotFile()).toEqual(before)
    })

    it('goes with the vault on destroy', async () => {
        await ensureAutofillKey()

        await destroyVault()

        expect(readSlotFile()).toBeNull()
        await expect(getAutofillKeyCopy()).rejects.toBeInstanceOf(
            AutofillKeyMissingError,
        )
    })
})
