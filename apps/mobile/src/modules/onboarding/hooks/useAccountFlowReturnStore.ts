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
import type { PostCreateReturnTarget } from '../routes/types'

type AccountFlowReturnState = {
    returnTo: Nullable<PostCreateReturnTarget>
}

type AccountFlowReturnActions = {
    setReturnTo: (returnTo: PostCreateReturnTarget) => void
    clearReturnTo: () => void
}

// Held for one AddAccount visit, so every exit in it (Ledger, shared, import,
// naming) returns to the caller without each screen carrying it as a param.
// The AddAccount route clears it when removed, so an abandoned visit can't
// send a later, unrelated one back to that caller.
export const useAccountFlowReturnStore = create<
    AccountFlowReturnState & AccountFlowReturnActions
>()(set => ({
    returnTo: null,
    setReturnTo: returnTo => set({ returnTo }),
    clearReturnTo: () => set({ returnTo: null }),
}))

registerStore({
    name: 'account-flow-return-store',
    clearStorage: () => {},
    resetState: () => useAccountFlowReturnStore.getState().clearReturnTo(),
})
