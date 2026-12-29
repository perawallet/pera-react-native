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
import { registerStore } from '@perawallet/wallet-core-shared'

export type UndeliveredReplyKind =
    | 'signature'
    | 'transactionSent'
    | 'transactionUnknown'
    | 'paymentSent'
    | 'paymentFailed'
    | 'paymentUnknown'

export type UndeliveredReply = {
    id: string
    kind: UndeliveredReplyKind
    /** The review sheet the notice waits behind. */
    reviewSheetId?: string
}

type UndeliveredReplyState = {
    notices: UndeliveredReply[]
    addNotice: (notice: UndeliveredReply) => void
    removeNotice: (id: string) => void
    clearNotices: () => void
}

export const useUndeliveredReplyStore = create<UndeliveredReplyState>()(
    set => ({
        notices: [],
        addNotice: notice =>
            set(state => ({ notices: [...state.notices, notice] })),
        removeNotice: id =>
            set(state => ({
                notices: state.notices.filter(notice => notice.id !== id),
            })),
        clearNotices: () => set({ notices: [] }),
    }),
)

registerStore({
    name: 'undelivered-reply-store',
    clearStorage: () => {},
    resetState: () => useUndeliveredReplyStore.getState().clearNotices(),
})
