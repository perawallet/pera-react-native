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
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    HardwareSecretExistsError,
    HardwareSecretMissingError,
    VaultUnreadableError,
} from '../errors'
import {
    createHardwareSecret,
    getHardwareSecret,
    removeHardwareSecret,
} from '../hardwareSecret'

describe('hardware secret', () => {
    beforeEach(async () => {
        await removeHardwareSecret()
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('throws when this device has none', async () => {
        await expect(getHardwareSecret()).rejects.toThrow(
            HardwareSecretMissingError,
        )
    })

    it('creates 32 bytes and stores them under its own service', async () => {
        const created = await createHardwareSecret()

        expect(created).toHaveLength(32)
        expect(await getHardwareSecret()).toEqual(created)
        expect(
            await getProvider().secureItem.read('pera.hardwareSecret'),
        ).toEqual(created)
    })

    it('never replaces an existing secret', async () => {
        const first = await createHardwareSecret()

        await expect(createHardwareSecret()).rejects.toThrow(
            HardwareSecretExistsError,
        )
        expect(await getHardwareSecret()).toEqual(first)
    })

    it('is gone once removed', async () => {
        await createHardwareSecret()

        await removeHardwareSecret()

        await expect(getHardwareSecret()).rejects.toThrow(
            HardwareSecretMissingError,
        )
    })

    it.each([16, 33])(
        'refuses a stored secret of %i bytes instead of using it',
        async length => {
            await getProvider().secureItem.write(
                'pera.hardwareSecret',
                new Uint8Array(length).fill(7),
            )

            await expect(getHardwareSecret()).rejects.toThrow(
                VaultUnreadableError,
            )
        },
    )

    // Reporting a locked Keychain as a missing secret would send the user to
    // passphrase recovery on a device that still holds its vault.
    it('passes a failed read through unchanged', async () => {
        const locked = new Error('interaction not allowed')
        vi.spyOn(getProvider().secureItem, 'read').mockRejectedValue(locked)

        await expect(getHardwareSecret()).rejects.toBe(locked)
    })

    it('rejects when the secret cannot be written', async () => {
        const failed = new Error('write failed')
        vi.spyOn(getProvider().secureItem, 'write').mockRejectedValue(failed)

        await expect(createHardwareSecret()).rejects.toBe(failed)
        await expect(getHardwareSecret()).rejects.toThrow(
            HardwareSecretMissingError,
        )
    })
})
