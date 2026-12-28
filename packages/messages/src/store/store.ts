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
import type { NotificationsState } from '../models'
import {
    guardedPersist,
    registerStore,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

const STORE_NAME = 'notifications-store'

const initialState = {
    notificationDisabledAccounts: [] as string[],
    inboxPollUntil: 0,
}

export const useNotificationsStore: UseBoundStore<
    WithPersist<StoreApi<NotificationsState>, unknown>
> = create<NotificationsState>()(
    guardedPersist(
        (set, get) => ({
            ...initialState,
            setAccountNotificationEnabled: (
                address: string,
                enabled: boolean,
            ) => {
                const current = get().notificationDisabledAccounts
                if (enabled) {
                    set({
                        notificationDisabledAccounts: current.filter(
                            a => a !== address,
                        ),
                    })
                } else {
                    if (!current.includes(address)) {
                        set({
                            notificationDisabledAccounts: [...current, address],
                        })
                    }
                }
            },
            isAccountNotificationEnabled: (address: string) => {
                return !get().notificationDisabledAccounts.includes(address)
            },
            setInboxPollUntil: inboxPollUntil => set({ inboxPollUntil }),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 1,
            partialize: state => ({
                notificationDisabledAccounts:
                    state.notificationDisabledAccounts,
            }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useNotificationsStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useNotificationsStore.getState().resetState(),
})
