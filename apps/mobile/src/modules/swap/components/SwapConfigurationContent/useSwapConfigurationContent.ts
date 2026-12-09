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

import { useCallback, useMemo, useState } from 'react'
import { Decimal } from 'decimal.js'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    isRouterSlippage,
    useSwapSettings,
    type SwapConfigurationResult,
} from '@perawallet/wallet-core-swaps'
import { trackEvent, SwapEvent, AnalyticsMetadataKey } from '@analytics'
import {
    BALANCE_PRESETS,
    CUSTOM_SLIPPAGE_KEY,
    MAX_BALANCE_PERCENT,
    MAX_SLIPPAGE,
    MIN_BALANCE_PERCENT,
    MIN_SLIPPAGE,
    SLIPPAGE_PRESETS,
    type BalancePreset,
    type SlippageInputError,
    type SlippageOption,
    type SlippagePreset,
} from './constants'

type UseSwapConfigurationContentParams = {
    scope: ChainScope
    onApply: (result: SwapConfigurationResult) => void
}

type UseSwapConfigurationContentResult = {
    balanceText: string
    setBalanceText: (text: string) => void
    selectedBalancePreset: Nullable<BalancePreset>
    selectBalancePreset: (preset: BalancePreset) => void
    isBalanceError: boolean
    slippageText: string
    setSlippageText: (text: string) => void
    selectedSlippagePreset: Nullable<SlippagePreset>
    selectSlippageOption: (option: SlippageOption) => void
    slippageError: Nullable<SlippageInputError>
    useLocalCurrency: boolean
    setUseLocalCurrency: (value: boolean) => void
    isApplyEnabled: boolean
    handleApply: () => void
}

const normalize = (text: string) => text.replaceAll(',', '.')

const isBalanceInvalid = (text: string): boolean => {
    if (text === '') return false
    const value = Number(text)
    if (Number.isNaN(value)) return true
    if (value === 0) return false
    return value < MIN_BALANCE_PERCENT || value > MAX_BALANCE_PERCENT
}

// The router refuses "1." and ".5", so what it receives is the canonical form.
const toCanonicalSlippage = (text: string): Nullable<string> => {
    try {
        return new Decimal(text).toFixed()
    } catch {
        return null
    }
}

// Range first, so "0.001" or "10.5" reads as out of range rather than a decimals problem.
const getSlippageError = (text: string): Nullable<SlippageInputError> => {
    if (text === '') return null
    const canonical = toCanonicalSlippage(text)
    if (canonical === null) return 'out_of_range'
    const value = Number(canonical)
    if (value < MIN_SLIPPAGE || value > MAX_SLIPPAGE) return 'out_of_range'
    return isRouterSlippage(canonical) ? null : 'too_many_decimals'
}

const presetMatching = <T extends number>(
    text: string,
    presets: readonly T[],
): Nullable<T> => {
    if (text === '') return null
    const value = Number(text)
    return presets.find(preset => preset === value) ?? null
}

export const useSwapConfigurationContent = ({
    scope,
    onApply,
}: UseSwapConfigurationContentParams): UseSwapConfigurationContentResult => {
    const { slippage, isLocalCurrencyInput } = useSwapSettings()

    const [balanceText, setBalanceTextState] = useState('')
    const [slippageText, setSlippageTextState] = useState(slippage ?? '')
    const [useLocalCurrency, setUseLocalCurrencyState] =
        useState(isLocalCurrencyInput)

    const setUseLocalCurrency = useCallback(
        (value: boolean) => {
            trackEvent(
                value
                    ? SwapEvent.SettingsLocalCurrencyOn
                    : SwapEvent.SettingsLocalCurrencyOff,
                { [AnalyticsMetadataKey.ChainId]: scope.chainId },
            )
            setUseLocalCurrencyState(value)
        },
        [scope.chainId],
    )

    const setBalanceText = useCallback((text: string) => {
        setBalanceTextState(normalize(text))
    }, [])

    const setSlippageText = useCallback((text: string) => {
        setSlippageTextState(normalize(text))
    }, [])

    const selectBalancePreset = useCallback(
        (preset: BalancePreset) => {
            setBalanceText(String(preset))
        },
        [setBalanceText],
    )

    const selectSlippageOption = useCallback(
        (option: SlippageOption) => {
            setSlippageText(
                option === CUSTOM_SLIPPAGE_KEY ? '' : String(option),
            )
        },
        [setSlippageText],
    )

    const selectedBalancePreset = useMemo(
        () => presetMatching(balanceText, BALANCE_PRESETS),
        [balanceText],
    )
    const selectedSlippagePreset = useMemo(
        () => presetMatching(slippageText, SLIPPAGE_PRESETS),
        [slippageText],
    )

    const isBalanceError = useMemo(
        () => isBalanceInvalid(balanceText),
        [balanceText],
    )
    const slippageError = useMemo(
        () => getSlippageError(slippageText),
        [slippageText],
    )

    const isApplyEnabled = !isBalanceError && slippageError === null

    const handleApply = useCallback(() => {
        if (!isApplyEnabled) return

        trackEvent(SwapEvent.SettingsApply, {
            [AnalyticsMetadataKey.ChainId]: scope.chainId,
        })

        const balanceValue = Number(balanceText)
        const balancePercentage =
            balanceText !== '' &&
            !Number.isNaN(balanceValue) &&
            balanceValue > 0
                ? balanceValue
                : null

        const slippageTolerance =
            slippageText === '' ? null : toCanonicalSlippage(slippageText)

        onApply({
            balancePercentage,
            slippageTolerance,
            useLocalCurrency,
        })
    }, [
        balanceText,
        slippageText,
        useLocalCurrency,
        isApplyEnabled,
        onApply,
        scope.chainId,
    ])

    return {
        balanceText,
        setBalanceText,
        selectedBalancePreset,
        selectBalancePreset,
        isBalanceError,
        slippageText,
        setSlippageText,
        selectedSlippagePreset,
        selectSlippageOption,
        slippageError,
        useLocalCurrency,
        setUseLocalCurrency,
        isApplyEnabled,
        handleApply,
    }
}
