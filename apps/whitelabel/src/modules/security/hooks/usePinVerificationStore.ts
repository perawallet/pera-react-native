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
import { registerStore, type Nullable } from '@perawallet/wallet-core-shared'

type PinVerificationStore = {
    isOpen: boolean
    resolve: Nullable<(isVerified: boolean) => void>
    request: () => Promise<boolean>
    settle: (isVerified: boolean) => void
    resetState: () => void
}

// One sheet serves every caller; a newer request fails the one it replaces so
// no caller is left waiting on a sheet that is no longer theirs.
export const usePinVerificationStore = create<PinVerificationStore>()(
    (set, get) => ({
        isOpen: false,
        resolve: null,
        request: () =>
            new Promise<boolean>(resolve => {
                get().resolve?.(false)
                set({ isOpen: true, resolve })
            }),
        settle: isVerified => {
            get().resolve?.(isVerified)
            set({ isOpen: false, resolve: null })
        },
        resetState: () => get().settle(false),
    }),
)

registerStore({
    name: 'pin-verification-store',
    clearStorage: () => {},
    resetState: () => usePinVerificationStore.getState().resetState(),
})
