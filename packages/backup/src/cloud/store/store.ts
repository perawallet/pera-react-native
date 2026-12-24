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

import { create } from 'zustand'
import { guardedPersist, registerStore } from '@perawallet/wallet-core-shared'
import { clearInEveryKeystore, keystoreScopedStorage } from './keystoreScope'
import type { BaseStoreState, Nullable } from '@perawallet/wallet-core-shared'
import type {
    CloudBackupActions,
    CloudBackupState,
    CloudBackupStore,
} from '../models'

const STORE_NAME = 'cloud-backup-store'

const initialState = {
    backupId: null as Nullable<string>,
    salt: null as Nullable<string>,
    deviceId: null as Nullable<string>,
    credentialsConfirmed: false,
}

type SetState = (partial: Partial<CloudBackupStore>) => void
type GetState = () => CloudBackupStore

const createActions = (
    set: SetState,
    get: GetState,
): CloudBackupActions & BaseStoreState => ({
    setConfigured: ({ backupId, salt, deviceId, credentialsConfirmed }) =>
        set({ backupId, salt, deviceId, credentialsConfirmed }),
    confirmCredentials: () => set({ credentialsConfirmed: true }),
    isConfigured: () => get().backupId != null,
    needsCredentialsConfirmation: () =>
        get().backupId != null && !get().credentialsConfirmed,
    resetState: () => set(initialState),
})

const persistedState = (state: CloudBackupStore) => ({
    backupId: state.backupId,
    salt: state.salt,
    deviceId: state.deviceId,
    credentialsConfirmed: state.credentialsConfirmed,
})

export const useCloudBackupStore = create<CloudBackupStore>()(
    guardedPersist(
        (set, get) => ({ ...initialState, ...createActions(set, get) }),
        {
            name: STORE_NAME,
            storage: keystoreScopedStorage,
            version: 1,
            partialize: persistedState,
        },
    ),
)

export const readCloudBackupCredentials = (): Pick<
    CloudBackupState,
    'backupId' | 'salt'
> => {
    const { backupId, salt } = useCloudBackupStore.getState()
    return { backupId, salt }
}

registerStore({
    name: STORE_NAME,
    clearStorage: () => {
        ;(
            useCloudBackupStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage()
        clearInEveryKeystore(STORE_NAME)
    },
    resetState: () => useCloudBackupStore.getState().resetState(),
})
