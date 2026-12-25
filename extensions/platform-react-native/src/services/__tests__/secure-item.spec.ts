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
import { RNSecureItemService } from '../secure-item'

const keychain = vi.hoisted(() => ({
    setGenericPassword: vi.fn(),
    getGenericPassword: vi.fn(),
    resetGenericPassword: vi.fn(),
}))

vi.mock('react-native-keychain', () => ({
    ...keychain,
    ACCESSIBLE: {
        WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'AccessibleWhenUnlockedThisDeviceOnly',
    },
}))

describe('RNSecureItemService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        keychain.setGenericPassword.mockResolvedValue({ service: 's' })
        keychain.resetGenericPassword.mockResolvedValue(true)
    })

    it('writes hex under the service, device-only and only while unlocked', async () => {
        await new RNSecureItemService().write('svc', Uint8Array.of(0, 171, 255))

        expect(keychain.setGenericPassword).toHaveBeenCalledWith(
            'pera',
            '00abff',
            {
                service: 'svc',
                accessible: 'AccessibleWhenUnlockedThisDeviceOnly',
                storage: 'KeystoreAESGCM_NoAuth_TEE',
            },
        )
    })

    it('rejects when the Keychain refuses the write', async () => {
        keychain.setGenericPassword.mockResolvedValue(false)

        await expect(
            new RNSecureItemService().write('svc', Uint8Array.of(1)),
        ).rejects.toThrow()
    })

    it('reads the stored bytes back', async () => {
        keychain.getGenericPassword.mockResolvedValue({
            username: 'pera',
            password: '00abff',
        })

        const bytes = await new RNSecureItemService().read('svc')

        expect(keychain.getGenericPassword).toHaveBeenCalledWith({
            service: 'svc',
        })
        expect(bytes).toEqual(Uint8Array.of(0, 171, 255))
    })

    it('returns null when nothing is stored', async () => {
        keychain.getGenericPassword.mockResolvedValue(false)

        expect(await new RNSecureItemService().read('svc')).toBeNull()
    })

    it('rejects a stored value that is not hex rather than returning wrong bytes', async () => {
        keychain.getGenericPassword.mockResolvedValue({
            username: 'pera',
            password: 'zz',
        })

        await expect(new RNSecureItemService().read('svc')).rejects.toThrow()
    })

    it('passes a locked-device read failure through', async () => {
        keychain.getGenericPassword.mockRejectedValue(new Error('-25308'))

        await expect(new RNSecureItemService().read('svc')).rejects.toThrow(
            '-25308',
        )
    })

    it('removes the service, also when nothing is stored', async () => {
        keychain.resetGenericPassword.mockResolvedValue(false)

        await new RNSecureItemService().remove('svc')

        expect(keychain.resetGenericPassword).toHaveBeenCalledWith({
            service: 'svc',
        })
    })
})
