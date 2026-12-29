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

export const name = '@perawallet/wallet-core-swaps'

export * from './analytics'
export * from './hooks'
export * from './models'
export * from './api'
export * from './utils'
export * from './execution'
export {
    isSwapChain,
    swapAdapterFor,
    swapChainAdapters,
    SwapAccountUnsupportedError,
    SwapCosignUnsupportedError,
    type EnsureSwapReceivable,
    type SwapChainAdapter,
    type SwapSourceCost,
} from './chain-adapter'
export {
    SwapDestinationChainError,
    SwapDestinationNotReadyError,
    SwapPartlySentError,
    SwapQuoteMismatchError,
} from './errors'
export {
    useSwapsStore,
    useSwapHandoffStore,
    useSwapTrackingStore,
    markSwapQuoteOrdered,
    isSwapQuoteOrdered,
} from './store'
