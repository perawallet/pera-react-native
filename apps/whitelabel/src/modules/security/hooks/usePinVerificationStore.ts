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

type PendingRequest = {
    id: number
    resolve: (isVerified: boolean) => void
    /** Decided but held until the sheet has finished closing. */
    verdict: Nullable<boolean>
}

type PinVerificationStore = {
    /** The newest request's id; the sheet keys its content and dismissal on it. */
    requestId: number
    isOpen: boolean
    pending: Nullable<PendingRequest>
    request: () => Promise<boolean>
    /** Closes the sheet for request `id`; the caller hears once it is gone. */
    close: (id: number, isVerified: boolean) => void
    /** The sheet for request `id` has finished closing. */
    finish: (id: number) => void
    resetState: () => void
}

// One sheet serves every caller. A caller is answered only once the sheet has
// finished closing: its backdrop swallows taps until then, so an earlier answer
// lets the caller's screen look live while its first tap is lost.
export const usePinVerificationStore = create<PinVerificationStore>()(
    (set, get) => ({
        requestId: 0,
        isOpen: false,
        pending: null,
        request: () =>
            new Promise<boolean>(resolve => {
                // A newer request fails the one it replaces unless that one was
                // already decided, so no caller waits on a sheet that isn't theirs.
                const { pending, requestId } = get()
                pending?.resolve(pending.verdict ?? false)
                const id = requestId + 1
                set({
                    requestId: id,
                    isOpen: true,
                    pending: { id, resolve, verdict: null },
                })
            }),
        close: (id, isVerified) => {
            const { pending, isOpen } = get()
            if (!isOpen || pending?.id !== id) return
            set({ isOpen: false, pending: { ...pending, verdict: isVerified } })
        },
        finish: id => {
            const { pending, isOpen } = get()
            if (isOpen || pending?.id !== id) return
            pending.resolve(pending.verdict ?? false)
            set({ pending: null })
        },
        resetState: () => {
            get().pending?.resolve(false)
            set({ isOpen: false, pending: null })
        },
    }),
)

registerStore({
    name: 'pin-verification-store',
    clearStorage: () => {},
    resetState: () => usePinVerificationStore.getState().resetState(),
})
