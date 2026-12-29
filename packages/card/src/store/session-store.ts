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
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import type { CardSessionState } from '../models'
import { LEGACY_SESSION_SCOPE_KEY } from '../session/secret-ids'
import { migrateCardSessionState } from './card-session-store.v2.migration'

const STORE_NAME = 'card-session-store'

// Only non-sensitive sign-in flags live here. Tokens are stored in the
// encrypted KMS keystore (see session/session.ts), never in this store.
const initialState: Pick<
    CardSessionState,
    'authenticatedScopeKeys' | 'legacySession'
> = {
    authenticatedScopeKeys: [],
    legacySession: 'unknown',
}

export const useCardSessionStore: UseBoundStore<
    WithPersist<StoreApi<CardSessionState>, unknown>
> = create<CardSessionState>()(
    guardedPersist(
        set => ({
            ...initialState,
            setAuthenticated: (scope: ChainScope, isAuthenticated: boolean) =>
                set(state => {
                    const key = toScopeKey(scope)
                    const others = state.authenticatedScopeKeys.filter(
                        other => other !== key,
                    )
                    return {
                        authenticatedScopeKeys: isAuthenticated
                            ? [...others, key]
                            : others,
                        // Signing in or out on the legacy network says who
                        // owns its slot.
                        ...(key === LEGACY_SESSION_SCOPE_KEY && {
                            legacySession: 'settled' as const,
                        }),
                    }
                }),
            resetState: () => set(initialState),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 2,
            migrate: migrateCardSessionState,
            partialize: state => ({
                authenticatedScopeKeys: state.authenticatedScopeKeys,
                legacySession: state.legacySession,
            }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () =>
        (
            useCardSessionStore as unknown as {
                persist: { clearStorage: () => void }
            }
        ).persist.clearStorage(),
    resetState: () => useCardSessionStore.getState().resetState(),
})
