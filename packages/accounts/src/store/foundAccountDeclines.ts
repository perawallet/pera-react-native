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
    type Nullable,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { WalletAccount } from '../models'

/**
 * Keystore key id → epoch ms until which a found account holding it isn't
 * offered; `null` means it is never offered again.
 */
export type DeclinedFoundKeys = Record<string, Nullable<number>>

type FoundAccountDeclinesState = BaseStoreState & {
    declinedKeys: DeclinedFoundKeys
    /** Never shortens a decline a key already has. */
    declineKeys: (keyIds: readonly string[], until: Nullable<number>) => void
}

const STORE_NAME = 'found-account-declines'

const initialState = { declinedKeys: {} as DeclinedFoundKeys }

/**
 * Whether the user declined every key of this found account and the decline
 * still holds at `now` (epoch ms). An account with no key is never declined.
 */
export const isFoundAccountDeclined = (
    account: WalletAccount,
    declinedKeys: DeclinedFoundKeys,
    now: number,
): boolean => {
    const keyIds = Object.values(account.chains).flatMap(entry =>
        entry?.keyPairId === undefined ? [] : [entry.keyPairId],
    )
    return (
        keyIds.length > 0 &&
        keyIds.every(keyId => {
            if (!(keyId in declinedKeys)) return false
            const until = declinedKeys[keyId]
            return until === null || until > now
        })
    )
}

// Losing this blob only brings the offer back; nothing here can delete a key.
export const useFoundAccountDeclinesStore: UseBoundStore<
    WithPersist<StoreApi<FoundAccountDeclinesState>, unknown>
> = create<FoundAccountDeclinesState>()(
    guardedPersist(
        set => ({
            ...initialState,
            declineKeys: (keyIds, until) =>
                set(state => {
                    const declinedKeys = { ...state.declinedKeys }
                    for (const keyId of keyIds) {
                        const held = declinedKeys[keyId]
                        if (held === null) continue
                        if (
                            held !== undefined &&
                            until !== null &&
                            held > until
                        ) {
                            continue
                        }
                        declinedKeys[keyId] = until
                    }
                    return { declinedKeys }
                }),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 1,
            partialize: state => ({ declinedKeys: state.declinedKeys }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useFoundAccountDeclinesStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useFoundAccountDeclinesStore.getState().resetState(),
})
