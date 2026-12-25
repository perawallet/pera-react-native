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
import { quarantineKeyFor } from '@perawallet/wallet-core-shared'
import {
    getProvider,
    nameInKeystore,
} from '@perawallet/wallet-extension-provider'
import { clearInEveryKeystore, keystoreScopedStorage } from '../keystoreScope'
import { useCloudBackupStore } from '../store'
import { useBackupSyncStateStore } from '../syncStateStore'

describe('clearInEveryKeystore', () => {
    beforeEach(() => {
        getProvider().keyValueStorage.setItem('other-store', 'kept')
    })

    it('leaves no copy of the store behind from any keystore', () => {
        const storage = getProvider().keyValueStorage
        const names = ['a-store', quarantineKeyFor('a-store')].flatMap(name => [
            name,
            `${name}-2`,
        ])
        names.forEach(name => storage.setItem(name, 'backup'))

        clearInEveryKeystore('a-store')

        expect(names.map(name => storage.getItem(name))).toEqual(
            names.map(() => null),
        )
        expect(storage.getItem('other-store')).toBe('kept')
    })
})

describe('keystoreScopedStorage', () => {
    it('never shows one keystore the backup of another', () => {
        keystoreScopedStorage().setItem('a-store', 'first')
        vi.mocked(nameInKeystore).mockImplementation(name => `${name}-2`)

        const second = keystoreScopedStorage()
        expect(second.getItem('a-store')).toBeNull()
        second.setItem('a-store', 'second')
        second.removeItem('a-store')

        vi.mocked(nameInKeystore).mockImplementation(name => name)
        expect(keystoreScopedStorage().getItem('a-store')).toBe('first')
    })

    it.each([
        ['cloud-backup-store', useCloudBackupStore],
        ['backup-sync-state-store', useBackupSyncStateStore],
    ])('keeps %s apart', async (name, store) => {
        getProvider().keyValueStorage.setItem(name, 'first')
        vi.mocked(nameInKeystore).mockImplementation(key => `${key}-2`)

        store.getState().resetState()

        expect(getProvider().keyValueStorage.getItem(name)).toBe('first')
        expect(
            getProvider().keyValueStorage.getItem(`${name}-2`),
        ).not.toBeNull()
        vi.mocked(nameInKeystore).mockImplementation(key => key)
    })
})
