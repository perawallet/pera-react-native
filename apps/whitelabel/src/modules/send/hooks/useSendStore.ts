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
import type { Decimal } from 'decimal.js'
import {
    registerStore,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import type { HoldingRowModel } from '@modules/portfolio'

/** Where the flow started, and so where it returns, its activity in view. */
export type SendOrigin = 'home' | 'asset'

type SendState = {
    /** The asset sent; its chain is the chain the whole send runs on. */
    asset: Nullable<HoldingRowModel>
    origin: SendOrigin
    /** Canonical form, from `validateRecipient`. */
    recipient: Nullable<string>
    /** The user checked a look-alike recipient; cleared whenever the recipient changes. */
    isRecipientAcknowledged: boolean
    /** Display units of `asset`. */
    amount: Optional<Decimal>
    /** The amount is the most the balance allows, so the review re-sizes it to the fee. */
    isMax: boolean
    /** Base units of the native asset: the max fee shown on the review, which the build must stay within. */
    confirmedMaxFee: Optional<Decimal>
}

type SendActions = {
    /** Starts a fresh send of `asset`: anything picked for another asset or chain is dropped. */
    setAsset: (asset: HoldingRowModel, origin?: SendOrigin) => void
    setRecipient: (address: string) => void
    setIsRecipientAcknowledged: (isAcknowledged: boolean) => void
    setAmount: (amount: Optional<Decimal>) => void
    setMax: (amount: Decimal) => void
    /** Records what Review confirmed; keeps `isMax` so a return to Review re-sizes again. */
    confirmReview: (amount: Decimal, maxFee: Optional<Decimal>) => void
    resetState: () => void
}

const initialState: SendState = {
    asset: null,
    origin: 'home',
    recipient: null,
    isRecipientAcknowledged: false,
    amount: undefined,
    isMax: false,
    confirmedMaxFee: undefined,
}

export const useSendStore = create<SendState & SendActions>()(set => ({
    ...initialState,
    setAsset: (asset, origin = 'home') =>
        set({ ...initialState, asset, origin }),
    setRecipient: recipient =>
        set({ recipient, isRecipientAcknowledged: false }),
    setIsRecipientAcknowledged: isRecipientAcknowledged =>
        set({ isRecipientAcknowledged }),
    setAmount: amount => set({ amount, isMax: false }),
    setMax: amount => set({ amount, isMax: true }),
    confirmReview: (amount, maxFee) => set({ amount, confirmedMaxFee: maxFee }),
    resetState: () => set(initialState),
}))

registerStore({
    name: 'send-store',
    clearStorage: () => {},
    resetState: () => useSendStore.getState().resetState(),
})
