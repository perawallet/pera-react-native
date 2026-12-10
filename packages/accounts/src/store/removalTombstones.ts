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

import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
    guardedPersist,
    registerStore,
    type BaseStoreState,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import {
    getKeystoreStore,
    getProvider,
} from '@perawallet/wallet-extension-provider'
import type { AccountRemovalTombstone, WalletAccount } from '../models'
import { accountKeyIds, keyAncestors } from '../credentials/keyAncestry'

type AccountRemovalTombstoneState = BaseStoreState & {
    tombstones: AccountRemovalTombstone[]
    /** Replaces any entry for the same account. */
    addTombstone: (tombstone: AccountRemovalTombstone) => void
    clearTombstone: (accountId: string) => void
    /**
     * Drops each tombstone naming a key, or a seed above one, that `accounts`
     * reference again: a raw key re-imported under its deterministic id would
     * otherwise be deleted as part of a removal the user has since reversed.
     */
    forgetReferencedBy: (accounts: readonly WalletAccount[]) => void
}

const STORE_NAME = 'account-removal-tombstones'

const initialState = { tombstones: [] as AccountRemovalTombstone[] }

// An unreadable blob hydrates as no tombstones, which would let reconcile offer
// the keys of accounts the user removed; the guard reports it as a block.
let isReadFailed = false

/** False when the last hydration could not read the stored tombstones. */
export const isAccountRemovalTombstoneStoreReadable = (): boolean =>
    !isReadFailed

// A store of its own, so resetting or losing the accounts blob cannot take the
// record of what the user deleted with it.
export const useAccountRemovalTombstoneStore: UseBoundStore<
    WithPersist<StoreApi<AccountRemovalTombstoneState>, unknown>
> = create<AccountRemovalTombstoneState>()(
    guardedPersist(
        (set, get) => ({
            ...initialState,
            addTombstone: tombstone =>
                set(state => ({
                    tombstones: [
                        ...state.tombstones.filter(
                            held => held.accountId !== tombstone.accountId,
                        ),
                        tombstone,
                    ],
                })),
            clearTombstone: accountId =>
                set(state => ({
                    tombstones: state.tombstones.filter(
                        held => held.accountId !== accountId,
                    ),
                })),
            forgetReferencedBy: accounts => {
                if (get().tombstones.length === 0) return
                const referenced = keyAncestors(
                    accountKeyIds(accounts),
                    getKeystoreStore().state.keys,
                )
                set(state => ({
                    tombstones: state.tombstones.filter(
                        ({ keyIds, seedIds }) =>
                            ![...keyIds, ...seedIds].some(id =>
                                referenced.has(id),
                            ),
                    ),
                }))
            },
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 1,
            partialize: state => ({ tombstones: state.tombstones }),
            onRehydrateStorage: () => {
                isReadFailed = false
                return undefined
            },
            onWritesBlocked: () => {
                isReadFailed = true
            },
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useAccountRemovalTombstoneStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useAccountRemovalTombstoneStore.getState().resetState(),
})
