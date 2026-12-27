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

import { useMemo } from 'react'
import { Decimal } from 'decimal.js'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { useCurrency } from './useCurrency'
import { useCurrenciesQuery } from './useCurrenciesQuery'

export type UseLocalCurrencyResult = {
    localCurrency: string
    localCurrencySymbol: string
    localRate: Nullable<Decimal>
}

/**
 * The preferred currency, which is always a fiat one, with its symbol and the
 * USD rate used for conversions. The symbol falls back to the currency code
 * when unknown.
 */
export const useLocalCurrency = (scope: ChainScope): UseLocalCurrencyResult => {
    const { preferredCurrency: localCurrency, usdToPreferred } =
        useCurrency(scope)

    const { data: currencies } = useCurrenciesQuery()
    const localCurrencySymbol = useMemo(
        () =>
            currencies?.find(currency => currency.id === localCurrency)
                ?.symbol ?? localCurrency,
        [currencies, localCurrency],
    )

    const localRate = useMemo(
        () => usdToPreferred(new Decimal(1)),
        [usdToPreferred],
    )

    return { localCurrency, localCurrencySymbol, localRate }
}
