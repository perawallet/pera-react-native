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
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { AppIntegrityStore } from '../models'
import { removeSavedIntegrityTokens } from '../services/savedIntegrityToken'

const STORE_NAME = 'app-integrity-store'

const initialState = {
    integrityToken: null,
    expiresAt: null,
    keyId: null,
    deviceInstallationId: null,
    status: 'idle' as const,
    lastError: null,
    lastAttemptAt: null,
    lastSuccessAt: null,
}

export const useAppIntegrityStore: UseBoundStore<
    WithPersist<StoreApi<AppIntegrityStore>, unknown>
> = create<AppIntegrityStore>()(
    guardedPersist(
        set => ({
            ...initialState,
            setRegistration: ({
                integrityToken,
                expiresAt,
                keyId,
                deviceInstallationId,
            }) =>
                set({
                    integrityToken,
                    expiresAt,
                    keyId,
                    deviceInstallationId,
                    status: 'success',
                    lastError: null,
                    lastSuccessAt: new Date().toISOString(),
                }),
            restoreToken: ({ integrityToken, expiresAt }) =>
                set({
                    integrityToken,
                    expiresAt,
                    status: 'success',
                    lastError: null,
                }),
            clearToken: () =>
                set({ integrityToken: null, expiresAt: null, status: 'idle' }),
            setStatus: status => set({ status }),
            setError: message => set({ status: 'error', lastError: message }),
            setLastAttemptAt: iso => set({ lastAttemptAt: iso }),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            // `integrityToken` and `expiresAt` are intentionally NOT persisted:
            // the token is a bearer-style attestation credential and the
            // platform key-value storage is unencrypted (plaintext MMKV on RN).
            // It is kept across launches in the platform's secure storage
            // instead, see `services/savedIntegrityToken`. `keyId` and
            // `deviceInstallationId` are non-secret identifiers and are kept
            // here so iOS can reuse its App Attest key across launches.
            partialize: state => ({
                keyId: state.keyId,
                deviceInstallationId: state.deviceInstallationId,
                status: state.status,
                lastError: state.lastError,
                lastAttemptAt: state.lastAttemptAt,
                lastSuccessAt: state.lastSuccessAt,
            }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () => {
        void removeSavedIntegrityTokens()
        ;(
            useAppIntegrityStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage()
    },
    resetState: () => useAppIntegrityStore.getState().resetState(),
})
