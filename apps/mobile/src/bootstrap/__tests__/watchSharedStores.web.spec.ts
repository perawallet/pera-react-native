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
import { persistQueryClientSubscribe } from '@tanstack/react-query-persist-client'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { ChromeKeyValueStorageService } from '@perawallet/wallet-extension-platform-chrome'
import { createChromeFake } from '@perawallet/wallet-extension-platform-chrome/test-utils'
import { QUERY_CACHE_STORAGE_KEY } from '@providers/query-cache-persister'
import { shouldDehydrateQuery } from '@providers/query-persistence'

vi.unmock('@perawallet/wallet-core-accounts')
vi.unmock('@perawallet/wallet-core-settings')
vi.unmock('@perawallet/wallet-core-contacts')
vi.unmock('@perawallet/wallet-core-currencies')
vi.unmock('@perawallet/wallet-core-chain-shared')

const account = (id: string): WalletAccount =>
    ({
        id,
        name: id,
        custody: { kind: 'watch' },
        chains: { algorand: { address: id } },
    }) as unknown as WalletAccount

/** One extension page: its own copy of every store module, over the shared chrome.storage. */
const openPage = async (beforeListening = () => {}) => {
    vi.resetModules()
    const keyValueStorage = new ChromeKeyValueStorageService()
    await keyValueStorage.hydrate()
    const refreshSharedKeys = vi.fn(() => Promise.resolve())
    const suspendBackupSync = vi.fn(async () => () => {})
    vi.doMock('@perawallet/wallet-extension-platform-chrome', () => ({
        onExternalKvChange: (listener: (key: string) => void) =>
            keyValueStorage.onExternalChange(listener),
    }))
    vi.doMock('@perawallet/wallet-extension-provider', async original => {
        const actual =
            await original<
                typeof import('@perawallet/wallet-extension-provider')
            >()
        const provider = Object.assign(Object.create(actual.getProvider()), {
            keyValueStorage,
        })
        return { ...actual, getProvider: () => provider, refreshSharedKeys }
    })
    vi.doMock('@perawallet/wallet-core-backup', async original => ({
        ...(await original<typeof import('@perawallet/wallet-core-backup')>()),
        suspendBackupSync,
    }))
    const accounts = await import('@perawallet/wallet-core-accounts')
    const { useSettingsStore } =
        await import('@perawallet/wallet-core-settings')
    const backup = await import('@perawallet/wallet-core-backup')
    const { useContactsStore } =
        await import('@perawallet/wallet-core-contacts')
    const { useCurrenciesStore } =
        await import('@perawallet/wallet-core-currencies')
    const { useDeviceStore } = await import('@perawallet/wallet-core-device')
    const { openDatabaseSession } =
        await import('@perawallet/wallet-core-database')
    const { queryClient } = await import('@providers/queryClient')
    const { createQueryCachePersister } =
        await import('@providers/query-cache-persister')
    const { watchSharedStores } = await import('../watchSharedStores.web')
    await accounts.rehydrateAccountsStore()
    beforeListening()
    const stop = watchSharedStores()
    const store = accounts.useAccountsStore
    return {
        store,
        tombstones: accounts.useAccountRemovalTombstoneStore,
        settings: useSettingsStore,
        backup: backup.useCloudBackupStore,
        backupSync: backup.useBackupSyncStateStore,
        backupSources: backup.createBackupSyncStoreSources('algorand'),
        contacts: useContactsStore,
        currencies: useCurrenciesStore,
        hiddenTokens: accounts.useHiddenTokensStore,
        keptTokens: accounts.useKeptTokensStore,
        device: useDeviceStore,
        openDatabaseSession,
        refreshSharedKeys,
        suspendBackupSync,
        keyValueStorage,
        queryClient,
        saveQueryCache: () =>
            persistQueryClientSubscribe({
                queryClient,
                persister: createQueryCachePersister(keyValueStorage, 0),
                dehydrateOptions: { shouldDehydrateQuery },
            }),
        stop,
        ids: () => store.getState().accounts.map(({ id }) => id),
    }
}

describe('watchSharedStores', () => {
    let fake: ReturnType<typeof createChromeFake>
    const storedIds = () =>
        (
            JSON.parse(String(fake.data.get('kv:accounts-store'))) as {
                state: { accounts: WalletAccount[] }
            }
        ).state.accounts.map(({ id }) => id)

    beforeEach(() => {
        fake = createChromeFake()
        vi.stubGlobal('chrome', fake.chrome)
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    const openTabAndPopup = async () => {
        const first = await openPage()
        first.store.getState().setAccounts([account('A'), account('B')])
        first.stop()
        return { tab: await openPage(), popup: await openPage() }
    }

    it('does not undo an add and a removal in the popup with a later write in the tab', async () => {
        const { tab, popup } = await openTabAndPopup()

        popup.store.getState().setAccounts([account('A'), account('C')])
        tab.store.getState().setSelectedAccountId('A')

        expect(storedIds()).toEqual(['A', 'C'])
        expect(tab.ids()).toEqual(['A', 'C'])
    })

    it('keeps the account each page has open until it is removed elsewhere', async () => {
        const { tab, popup } = await openTabAndPopup()
        tab.store.getState().setSelectedAccountId('A')
        popup.store.getState().setSelectedAccountId('B')

        expect(tab.store.getState().selectedAccountId).toBe('A')
        expect(popup.store.getState().selectedAccountId).toBe('B')

        popup.store.getState().setAccounts([account('B')])

        expect(tab.store.getState().getSelectedAccount()?.id).toBe('B')
    })

    it('re-reads the keys with the accounts and the removal tombstones only', async () => {
        const { tab, popup } = await openTabAndPopup()

        popup.settings.getState().setPreference('seen', true)
        expect(tab.settings.getState().getPreference('seen')).toBe(true)
        expect(tab.refreshSharedKeys).not.toHaveBeenCalled()

        popup.store.getState().setAccounts([account('A')])
        expect(tab.refreshSharedKeys).toHaveBeenCalled()
        tab.refreshSharedKeys.mockClear()

        popup.tombstones
            .getState()
            .addTombstone({ accountId: 'B', keyIds: ['k'], seedIds: [] })
        expect(tab.tombstones.getState().tombstones).toHaveLength(1)
        expect(tab.refreshSharedKeys).toHaveBeenCalledOnce()
        expect(popup.refreshSharedKeys).not.toHaveBeenCalled()
    })

    it('picks up a setting changed while the page was starting', async () => {
        const { popup } = await openTabAndPopup()
        popup.settings.getState().setPreference('seen', true)

        const late = await openPage(() =>
            popup.settings.getState().setPreference('seen', false),
        )

        expect(late.settings.getState().getPreference('seen')).toBe(false)
    })

    it('reads what the popup saved about the backup, its keys before its id', async () => {
        const { tab, popup } = await openTabAndPopup()
        const syncState = { backupId: 'b', items: {} } as never
        let finishKeys = () => {}
        tab.refreshSharedKeys.mockImplementationOnce(
            () =>
                new Promise<void>(resolve => {
                    finishKeys = resolve
                }),
        )

        popup.backupSync.getState().setSyncState(syncState)
        expect(tab.backupSync.getState().syncState).toEqual(syncState)

        popup.backup.getState().setConfigured({
            backupId: 'b',
            salt: 's',
            deviceId: 'd',
            credentialsConfirmed: true,
        })
        expect(tab.refreshSharedKeys).toHaveBeenCalledOnce()
        expect(tab.backup.getState().backupId).toBeNull()

        finishKeys()
        await vi.waitFor(() => expect(tab.backup.getState().backupId).toBe('b'))
    })

    it('has what a sync in the popup imported by the time it reads that sync state', async () => {
        const { tab, popup } = await openTabAndPopup()
        const bob = { id: 'bob', name: 'Bob' }
        popup.contacts.setState({
            contacts: [{ ...bob, addresses: { algorand: 'OLD' } }],
        })
        const readSyncedData = ({ backupSources }: typeof tab) => ({
            contacts: backupSources.listContacts(),
            settings: backupSources.getSettings(),
        })
        let seenWithSyncState: unknown
        tab.backupSync.subscribe(() => {
            seenWithSyncState = readSyncedData(tab)
        })

        popup.contacts.setState({
            contacts: [{ ...bob, addresses: { algorand: 'NEW' } }],
        })
        popup.currencies.getState().setPreferredCurrency('EUR')
        const tokens = { A: { 'algorand:mainnet': ['1'] } }
        popup.hiddenTokens.setState({ hiddenTokens: tokens })
        popup.keptTokens.setState({ keptTokens: tokens })
        popup.settings.getState().setConfirmationMode('tap')
        popup.store.getState().setSortMode('manual')
        popup.backupSync
            .getState()
            .setSyncState({ backupId: 'b', items: {} } as never)

        expect(seenWithSyncState).toEqual(readSyncedData(popup))
        expect(seenWithSyncState).toMatchObject({
            contacts: [{ addresses: { algorand: 'NEW' } }],
            settings: {
                currency: { preferred: 'EUR' },
                hiddenTokens: tokens,
                keptTokens: tokens,
            },
        })
    })

    it('learns of a device secret the popup made, and keeps it on a later write', async () => {
        const { tab, popup } = await openTabAndPopup()

        popup.device.getState().markDeviceSecretMade('live')
        expect(tab.device.getState().secretDeployments).toEqual(['live'])
        expect(tab.refreshSharedKeys).not.toHaveBeenCalled()

        tab.device.getState().setPushToken('token')
        expect(popup.device.getState()).toMatchObject({
            secretDeployments: ['live'],
            pushToken: 'token',
        })
    })

    it('refuses a late database write once the popup has deleted every account', async () => {
        const { tab, popup } = await openTabAndPopup()
        const session = tab.openDatabaseSession()
        const save = vi.fn(() => Promise.resolve())

        popup.store.getState().setAccounts([account('A')])
        await session.write(save)
        expect(save).toHaveBeenCalledOnce()

        popup.store.persist.clearStorage()
        popup.store.getState().resetState()

        await expect(session.write(save)).rejects.toThrow()
        expect(save).toHaveBeenCalledOnce()
    })

    it('saves nothing and stops its backup sync from the start of a wipe in the popup to its end', async () => {
        const { tab, popup } = await openTabAndPopup()
        const save = vi.fn(() => Promise.resolve())
        const before = tab.openDatabaseSession()

        popup.keyValueStorage.setItem('wipe-in-progress', 'duress')

        await expect(before.write(save)).rejects.toThrow()
        await expect(tab.openDatabaseSession().write(save)).rejects.toThrow()
        expect(tab.suspendBackupSync).toHaveBeenCalledOnce()
        await popup.openDatabaseSession().write(save)
        expect(save).toHaveBeenCalledOnce()

        popup.keyValueStorage.removeItem('wipe-in-progress')
        await tab.openDatabaseSession().write(save)
        expect(save).toHaveBeenCalledTimes(2)
    })

    it('saves no query of the wiped wallet after a wipe in the popup', async () => {
        const { tab, popup } = await openTabAndPopup()
        const stopSaving = tab.saveQueryCache()
        const savedCache = () =>
            String(fake.data.get(`kv:${QUERY_CACHE_STORAGE_KEY}`))
        tab.queryClient.setQueryData(['names', 'OLD-BEFORE'], 'old')
        await vi.waitFor(() => expect(savedCache()).toContain('OLD-BEFORE'))

        popup.keyValueStorage.setItem('wipe-in-progress', 'delete-all')
        expect(tab.queryClient.getQueryCache().getAll()).toEqual([])
        // A screen still open reads its query again before the accounts go.
        tab.queryClient.setQueryData(['names', 'OLD-DURING'], 'old')
        popup.keyValueStorage.removeItem(QUERY_CACHE_STORAGE_KEY)
        popup.keyValueStorage.removeItem('wipe-in-progress')

        tab.queryClient.setQueryData(['names', 'NEW'], 'new')
        await vi.waitFor(() => expect(savedCache()).toContain('NEW'))
        expect(savedCache()).not.toContain('OLD')
        stopSaving()
    })

    it('still saves when a wipe that died left its mark before this page opened', async () => {
        const first = await openPage()
        first.keyValueStorage.setItem('wipe-in-progress', 'delete-all')
        first.stop()
        const tab = await openPage()
        const save = vi.fn(() => Promise.resolve())

        await tab.openDatabaseSession().write(save)

        expect(save).toHaveBeenCalledOnce()
        expect(tab.suspendBackupSync).not.toHaveBeenCalled()
    })

    it('does not bring accounts back after the popup deletes all data', async () => {
        const { tab, popup } = await openTabAndPopup()

        popup.store.persist.clearStorage()
        popup.store.getState().resetState()
        expect(tab.ids()).toEqual([])

        popup.store.getState().setAccounts([account('N')])
        tab.store.getState().setSortMode('manual')

        expect(storedIds()).toEqual(['N'])
        expect(tab.store.getState().getSelectedAccount()?.id).toBe('N')
    })
})
