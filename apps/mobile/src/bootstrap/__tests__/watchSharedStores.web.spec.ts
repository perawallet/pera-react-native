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
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { ChromeKeyValueStorageService } from '@perawallet/wallet-extension-platform-chrome'
import { createChromeFake } from '@perawallet/wallet-extension-platform-chrome/test-utils'

vi.unmock('@perawallet/wallet-core-accounts')
vi.unmock('@perawallet/wallet-core-settings')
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
    const accounts = await import('@perawallet/wallet-core-accounts')
    const { useSettingsStore } =
        await import('@perawallet/wallet-core-settings')
    const { watchSharedStores } = await import('../watchSharedStores.web')
    await accounts.rehydrateAccountsStore()
    beforeListening()
    const stop = watchSharedStores()
    const store = accounts.useAccountsStore
    return {
        store,
        tombstones: accounts.useAccountRemovalTombstoneStore,
        settings: useSettingsStore,
        refreshSharedKeys,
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
