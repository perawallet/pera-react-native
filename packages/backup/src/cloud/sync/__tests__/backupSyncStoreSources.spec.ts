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

import { describe, it, expect, vi } from 'vitest'

type Listener<S> = (state: S) => void

const mocks = vi.hoisted(() => ({
    accountListeners: [] as Listener<{ accounts: unknown[] }>[],
    contactListeners: [] as Listener<{ contacts?: unknown[] }>[],
    unsubscribe: vi.fn(),
    discoverChains: vi.fn(async (_accountId: string) => []),
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useNetworkStore: { getState: () => ({ mode: 'developer' }) },
}))

vi.mock('@perawallet/wallet-core-accounts', () => ({
    useAccountsStore: {
        getState: () => ({
            accounts: [{ address: 'ADDR1' }],
            discoverChains: mocks.discoverChains,
        }),
        subscribe: (listener: Listener<{ accounts: unknown[] }>) => {
            mocks.accountListeners.push(listener)
            return mocks.unsubscribe
        },
    },
}))

vi.mock('@perawallet/wallet-core-contacts', () => ({
    useContactsStore: {
        getState: () => ({ contacts: undefined }),
        subscribe: (listener: Listener<{ contacts?: unknown[] }>) => {
            mocks.contactListeners.push(listener)
            return mocks.unsubscribe
        },
    },
}))

vi.mock('../backupSettingsStores', () => ({
    readBackupSettings: vi.fn(),
    subscribeBackupSettings: vi.fn(),
    applyBackupSettings: vi.fn(),
}))

import {
    applyBackupSettings,
    readBackupSettings,
    subscribeBackupSettings,
} from '../backupSettingsStores'
import { createBackupSyncStoreSources } from '../backupSyncStoreSources'

describe('createBackupSyncStoreSources', () => {
    it('reads the deployment and accounts, and an unset contact list as empty', () => {
        const sources = createBackupSyncStoreSources('algorand')

        expect(sources.getDeployment()).toBe('developer')
        expect(sources.listAccounts()).toEqual([{ address: 'ADDR1' }])
        expect(sources.listContacts()).toEqual([])
    })

    it("searches an account's chains through the accounts store", async () => {
        const sources = createBackupSyncStoreSources('algorand')

        await sources.discoverChains('account-id')

        expect(mocks.discoverChains).toHaveBeenCalledWith('account-id')
    })

    it('hands subscribers the changed list and returns the store unsubscribe', () => {
        const sources = createBackupSyncStoreSources('algorand')
        const onAccounts = vi.fn()
        const onContacts = vi.fn()

        const unsubscribe = sources.subscribeAccounts(onAccounts)
        sources.subscribeContacts(onContacts)
        mocks.accountListeners[0]?.({ accounts: [{ address: 'ADDR2' }] })
        mocks.contactListeners[0]?.({})

        expect(onAccounts).toHaveBeenCalledWith([{ address: 'ADDR2' }])
        expect(onContacts).toHaveBeenCalledWith([])
        expect(unsubscribe).toBe(mocks.unsubscribe)
    })

    it("reads, watches and applies settings through the settings stores on the sources' chain", () => {
        const sources = createBackupSyncStoreSources('algorand')
        const settings = { language: 'de' }

        sources.getSettings()
        sources.importSettings(settings)

        expect(readBackupSettings).toHaveBeenCalledWith('algorand')
        expect(sources.subscribeSettings).toBe(subscribeBackupSettings)
        expect(applyBackupSettings).toHaveBeenCalledWith(settings, 'algorand')
    })
})
