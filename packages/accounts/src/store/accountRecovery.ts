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
    registerStore,
    type BaseStoreState,
} from '@perawallet/wallet-core-shared'
import type { WalletAccount } from '../models'
import { getAllAccounts } from './accountActions'

export type AccountReconciliationResult = {
    foundAccounts: WalletAccount[]
    keylessAccountIds: string[]
}

type AccountRecoveryState = BaseStoreState &
    AccountReconciliationResult & {
        setReconciliation: (result: AccountReconciliationResult) => void
        clearFoundAccounts: () => void
    }

const STORE_NAME = 'account-recovery-store'

const initialState = {
    foundAccounts: [] as WalletAccount[],
    keylessAccountIds: [] as string[],
}

// In memory only: the boot pass recomputes it from the keystore every launch.
export const useAccountRecoveryStore: UseBoundStore<
    StoreApi<AccountRecoveryState>
> = create<AccountRecoveryState>(set => ({
    ...initialState,
    setReconciliation: ({ foundAccounts, keylessAccountIds }) =>
        set({ foundAccounts, keylessAccountIds }),
    clearFoundAccounts: () => set({ foundAccounts: [] }),
    resetState: () => set(initialState),
}))

/** Accounts still in the wallet without the key to sign. */
export const countKeylessAccounts = (): number => {
    const { keylessAccountIds } = useAccountRecoveryStore.getState()
    return getAllAccounts().filter(({ id }) => keylessAccountIds.includes(id))
        .length
}

registerStore({
    name: STORE_NAME,
    clearStorage: () => {},
    resetState: () => useAccountRecoveryStore.getState().resetState(),
})
