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

import { useCallback, useState } from 'react'
import { useRemoteConfig } from '@perawallet/wallet-core-remote-config'
import { type Nullable } from '@perawallet/wallet-core-shared'
import {
    isPriceImpactWarningCovered,
    priceImpactWarningOf,
    readSwapPriceImpactThresholds,
    type PriceImpactWarning,
    type SwapQuote,
} from '@perawallet/wallet-core-swaps'

type UsePriceImpactAcknowledgementResult = {
    /** Null when the quote needs no extra confirmation. */
    warning: Nullable<PriceImpactWarning>
    isAcknowledged: boolean
    /** False while a warning is waiting for the user's acknowledgement. */
    isConfirmAllowed: boolean
    toggle: () => void
}

type Acknowledgement = { swapKey: string; warning: PriceImpactWarning }

// Everything the user chose. A fresh quote for the same choices keeps the
// acknowledgement as long as its warning is no worse.
const swapKeyOf = ({ provider, request }: SwapQuote): string =>
    JSON.stringify([provider, request])

export const usePriceImpactAcknowledgement = (
    quote: Nullable<SwapQuote>,
): UsePriceImpactAcknowledgementResult => {
    const thresholds = readSwapPriceImpactThresholds(useRemoteConfig())
    const [acknowledged, setAcknowledged] =
        useState<Nullable<Acknowledgement>>(null)

    const warning = quote ? priceImpactWarningOf(quote, thresholds) : null
    const swapKey = quote ? swapKeyOf(quote) : null
    const isAcknowledged =
        warning !== null &&
        acknowledged?.swapKey === swapKey &&
        isPriceImpactWarningCovered(acknowledged.warning, warning)

    const toggle = useCallback(() => {
        setAcknowledged(
            isAcknowledged || !warning || !swapKey
                ? null
                : { swapKey, warning },
        )
    }, [isAcknowledged, warning, swapKey])

    return {
        warning,
        isAcknowledged,
        isConfirmAllowed: warning === null || isAcknowledged,
        toggle,
    }
}
