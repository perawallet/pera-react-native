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
import type { BaseStoreState } from '@perawallet/wallet-core-shared'

// Quotes live minutes, so an older id can't be confirmed anyway.
const MAX_ORDERED_QUOTES = 50

type OrderedSwapQuotesState = BaseStoreState & {
    orderedQuoteIds: string[]
}

type OrderedSwapQuotesActions = {
    markQuoteOrdered: (quoteId: string) => void
}

export type OrderedSwapQuotesStore = OrderedSwapQuotesState &
    OrderedSwapQuotesActions

const initialState = { orderedQuoteIds: [] as string[] }

/**
 * Not persisted: the router refuses a quote it already holds an order for
 * (409), and a quote outlives the app by minutes at most.
 */
export const useOrderedSwapQuotesStore = create<OrderedSwapQuotesStore>()(
    set => ({
        ...initialState,
        markQuoteOrdered: quoteId =>
            set(state =>
                state.orderedQuoteIds.includes(quoteId)
                    ? state
                    : {
                          orderedQuoteIds: [
                              ...state.orderedQuoteIds,
                              quoteId,
                          ].slice(-MAX_ORDERED_QUOTES),
                      },
            ),
        resetState: () => set(initialState),
    }),
)

registerStore({
    name: 'swap-ordered-quotes-store',
    clearStorage: () => useOrderedSwapQuotesStore.getState().resetState(),
    resetState: () => useOrderedSwapQuotesStore.getState().resetState(),
})

/** Call before the order request: after a timeout the router may already hold the claim. */
export const markSwapQuoteOrdered = (quoteId: string): void =>
    useOrderedSwapQuotesStore.getState().markQuoteOrdered(quoteId)

export const isSwapQuoteOrdered = (quoteId: string): boolean =>
    useOrderedSwapQuotesStore.getState().orderedQuoteIds.includes(quoteId)
