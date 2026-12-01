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
import {
    toScopeKey,
    type ChainScope,
    type ChainScopeKey,
} from '@perawallet/wallet-core-chain-contract'
import { registerStore } from '@perawallet/wallet-core-shared'

export type SyncCatchUpStore = {
    /**
     * Scopes the current pass has still to read after they were marked stale:
     * at launch, on a return from the background, on a reconnect, and on the
     * chain of a send that just settled. Their stored balances may be out of
     * date until then.
     */
    pendingScopeKeys: readonly ChainScopeKey[]
    setPendingScopeKeys(keys: readonly ChainScopeKey[]): void
    resetState(): void
}

// In memory only: it describes the pass this process is running.
export const useSyncCatchUpStore = create<SyncCatchUpStore>(set => ({
    pendingScopeKeys: [],
    setPendingScopeKeys: keys => set({ pendingScopeKeys: keys }),
    resetState: () => set({ pendingScopeKeys: [] }),
}))

registerStore({
    name: 'sync-catch-up-store',
    clearStorage: () => {},
    resetState: () => useSyncCatchUpStore.getState().resetState(),
})

/** True while any of `scopes` is still waiting for its first read since launch or foreground. */
export const useIsSyncCatchingUp = (scopes: readonly ChainScope[]): boolean =>
    useSyncCatchUpStore(state =>
        scopes.some(scope =>
            state.pendingScopeKeys.includes(toScopeKey(scope)),
        ),
    )
