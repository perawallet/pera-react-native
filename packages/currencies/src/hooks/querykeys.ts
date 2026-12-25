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

import type {
    ChainScope,
    WalletMode,
} from '@perawallet/wallet-core-chain-contract'
import type { HistoryPeriod } from '@perawallet/wallet-core-shared'

const MODULE_PREFIX = 'currencies'

export const currencyQueryKeys = {
    all: [MODULE_PREFIX] as const,
    list: (deployment: WalletMode) => [MODULE_PREFIX, { deployment }] as const,
    price: (deployment: WalletMode, preferredFiatCurrency: string) =>
        [MODULE_PREFIX, { deployment, preferredFiatCurrency }] as const,
    history: (
        deployment: WalletMode,
        currencyId: string,
        period: HistoryPeriod,
    ) =>
        [MODULE_PREFIX, 'history', { deployment, currencyId, period }] as const,
    nativeUsdPrice: (scope: ChainScope) =>
        ['assets', 'prices', 'native-usd', { scope }] as const,
    nativeUsdPriceUpdatedAt: (scope: ChainScope) =>
        ['assets', 'prices', 'native-usd', 'updated-at', { scope }] as const,
}

// Aliases for backward compatibility
export const getCurrenciesQueryKey = currencyQueryKeys.list
export const getPreferredCurrencyPriceQueryKey = currencyQueryKeys.price
