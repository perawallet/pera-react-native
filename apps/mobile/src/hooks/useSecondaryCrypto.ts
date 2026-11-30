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

import { useCallback, useMemo } from 'react'
import type { Decimal } from 'decimal.js'
import { nativeAssetFor } from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import {
    getChainDescriptor,
    useSelectedScope,
} from '@perawallet/wallet-core-chain-shared'
import { useNativeUsdPriceQuery } from '@perawallet/wallet-core-currencies'
import { usePreferences } from '@perawallet/wallet-core-settings'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { UserPreferences } from '@constants/user-preferences'

export type SecondaryCryptoOption = {
    chainId: ChainId
    symbol: string
    name: string
    /** The native asset's id on `chainId`, which draws its glyph. */
    assetId: string
}

const OFFERED_SYMBOLS: readonly string[] = ['ALGO', 'ETH']

/** One option per offered native symbol: Base's ETH is Ethereum's ETH. */
export const secondaryCryptoOptions = (): SecondaryCryptoOption[] => {
    const bySymbol = new Map<string, SecondaryCryptoOption>()
    for (const { id } of getProvider().chains.list()) {
        const { displayName, nativeAsset } = getChainDescriptor(id)
        if (
            !OFFERED_SYMBOLS.includes(nativeAsset.symbol) ||
            bySymbol.has(nativeAsset.symbol)
        )
            continue
        bySymbol.set(nativeAsset.symbol, {
            chainId: id,
            symbol: nativeAsset.symbol,
            name: displayName,
            assetId: nativeAssetFor(id).assetId,
        })
    }
    return [...bySymbol.values()]
}

export type UseSecondaryCryptoResult = {
    options: SecondaryCryptoOption[]
    isEnabled: boolean
    setIsEnabled: (isEnabled: boolean) => void
    /** The chosen option, falling back to the first; `null` while disabled. */
    selected: Nullable<SecondaryCryptoOption>
    select: (symbol: string) => void
    /** The crypto line is the big one. */
    isShownFirst: boolean
    toggleShownFirst: () => void
    /** USD (display units) → the selected native asset (display units); `null` while unpriced. */
    usdToSelected: (usd: Nullable<Decimal>) => Nullable<Decimal>
}

export const useSecondaryCrypto = (): UseSecondaryCryptoResult => {
    const { getPreference, setPreference } = usePreferences()
    const options = useMemo(secondaryCryptoOptions, [])
    const isEnabled =
        getPreference(UserPreferences.secondaryCryptoEnabled) === true
    const storedSymbol = getPreference(UserPreferences.secondaryCryptoSymbol)
    const selected = isEnabled
        ? (options.find(option => option.symbol === storedSymbol) ??
          options[0] ??
          null)
        : null

    // Hooks can't be conditional, so a disabled feature reads the first chain's scope and never queries it.
    const scope = useSelectedScope(selected?.chainId ?? options[0].chainId)
    const { data: nativeUsdPrice } = useNativeUsdPriceQuery(
        scope,
        selected !== null,
    )

    const usdToSelected = useCallback(
        (usd: Nullable<Decimal>) =>
            usd && nativeUsdPrice && !nativeUsdPrice.isZero()
                ? usd.div(nativeUsdPrice)
                : null,
        [nativeUsdPrice],
    )

    const isShownFirst =
        selected !== null &&
        getPreference(UserPreferences.secondaryCryptoShownFirst) === true

    return {
        options,
        isEnabled,
        setIsEnabled: value =>
            setPreference(UserPreferences.secondaryCryptoEnabled, value),
        selected,
        select: symbol =>
            setPreference(UserPreferences.secondaryCryptoSymbol, symbol),
        isShownFirst,
        toggleShownFirst: () =>
            setPreference(
                UserPreferences.secondaryCryptoShownFirst,
                !isShownFirst,
            ),
        usdToSelected,
    }
}
