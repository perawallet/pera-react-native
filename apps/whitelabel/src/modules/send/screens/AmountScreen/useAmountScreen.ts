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
import { useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import { useIsNativeAssetId } from '@perawallet/wallet-core-assets'
import {
    baseUnitsToDisplayUnits,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    useSendFeeQuery,
    useSpendableBalanceQuery,
} from '@perawallet/wallet-core-transactions'
import type { HoldingRowModel } from '@modules/portfolio'
import type { SendStackParamList } from '@navigation/types'
import { SEND_FEE_PRESET } from '../../constants'
import { useSendScope } from '../../hooks/useSendScope'
import { useSendStore } from '../../hooks/useSendStore'
import { validateAmount, type AmountError } from '../../utils/validateAmount'

export type UseAmountScreenResult = {
    asset: Nullable<HoldingRowModel>
    /** Display units. */
    amount: Optional<Decimal>
    setAmount: (amount: Optional<Decimal>) => void
    /** Display units: the most this send can move, the fee already off for the native coin. */
    maxAmount: Optional<Decimal>
    isMaxDisabled: boolean
    setMax: () => void
    error: Nullable<AmountError>
    canContinue: boolean
    next: () => void
    goBack: () => void
}

const ZERO = new Decimal(0)

export const useAmountScreen = (): UseAmountScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { asset, scope, account, senderAddress } = useSendScope()
    const amount = useSendStore(state => state.amount)
    const setAmount = useSendStore(state => state.setAmount)
    const storeMax = useSendStore(state => state.setMax)
    const [hasTriedNext, setHasTriedNext] = useState(false)

    // Only the native coin pays the fee out of the amount; a token's MAX is its
    // balance. Pricing a token here would also be a zero-amount transfer, which
    // some tokens revert on.
    const isNativeAssetId = useIsNativeAssetId(scope)
    const isFeeReserved = !!asset && isNativeAssetId(asset.assetId)
    // The same fee the review prices from, so any amount derived here reserves
    // what the transaction can actually be charged.
    const { maxFeeAmount } = useSendFeeQuery({
        scope,
        senderAddress,
        assetId: isFeeReserved ? asset.assetId : undefined,
        feePreset: SEND_FEE_PRESET,
    })
    const reservedFee = isFeeReserved ? maxFeeAmount : ZERO

    // Until the fee is known the spendable balance would hold nothing back for
    // it, so MAX would offer an amount the send can't pay for.
    const spendableInput = useMemo(
        () =>
            account && asset && reservedFee
                ? {
                      account,
                      asset: { chainId: asset.chainId, assetId: asset.assetId },
                      scope,
                      fee: reservedFee,
                  }
                : undefined,
        [account, asset, scope, reservedFee],
    )
    const { data: spendable, isPending: isSpendablePending } =
        useSpendableBalanceQuery(spendableInput)

    const maxAmount = useMemo(
        () =>
            spendable && asset
                ? baseUnitsToDisplayUnits(spendable.max, asset.decimals)
                : undefined,
        [spendable, asset],
    )
    const isReady = maxAmount !== undefined && !isSpendablePending

    const validation =
        isReady && maxAmount && asset
            ? validateAmount(amount, maxAmount, asset.decimals)
            : null
    // An empty or zero field is where every entry starts, so it only reads as
    // an error once the user tries to move on.
    const isQuietError = validation === 'empty' || validation === 'zero'
    const error = isQuietError && !hasTriedNext ? null : validation

    const setMax = useCallback(() => {
        if (isReady && maxAmount) storeMax(maxAmount)
    }, [isReady, maxAmount, storeMax])

    const next = useCallback(() => {
        setHasTriedNext(true)
        if (!isReady || validation) return
        navigation.navigate('Review')
    }, [isReady, validation, navigation])

    return {
        asset,
        amount,
        setAmount,
        maxAmount,
        isMaxDisabled: !isReady,
        setMax,
        error,
        canContinue: isReady,
        next,
        goBack: navigation.goBack,
    }
}
