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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Decimal } from 'decimal.js'
import { useIsFocused, useNavigation } from '@react-navigation/native'
import type { NativeStackNavigationProp } from '@react-navigation/native-stack'
import {
    useIsNativeAssetId,
    useNativeAsset,
    useSingleAssetDetailsQuery,
} from '@perawallet/wallet-core-assets'
import {
    baseUnitsToDisplayUnits,
    displayUnitsToBaseUnits,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    sendFlowChainAdapters,
    useRecipientWarningQuery,
    useSendFeeQuery,
    useSpendableBalanceQuery,
    type ChainNotice,
} from '@perawallet/wallet-core-transactions'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { HoldingRowModel } from '@modules/portfolio'
import type { SendStackParamList } from '@navigation/types'
import { SEND_FEE_PRESET } from '../../constants'
import {
    useRecipientSafety,
    type UseRecipientSafetyResult,
} from '../../hooks/useRecipientSafety'
import { useSendScope } from '../../hooks/useSendScope'
import { useSendStore } from '../../hooks/useSendStore'

export type UseReviewScreenResult = {
    asset: Nullable<HoldingRowModel>
    recipient: Nullable<string>
    /** Display units of `asset`; a Max native send is re-sized to the fee. */
    amount: Optional<Decimal>
    /** Display units of the native asset; null until priced. */
    fee: Nullable<Decimal>
    nativeSymbol: string
    nativeDecimals: number
    /** True when the amount is the native coin, so it and the fee add up. */
    isNativeSend: boolean
    /** Display units of the native asset: amount plus fee for a native send, else the amount. */
    total: Decimal
    /**
     * Why the chain would refuse the send (a recipient left below its minimum
     * balance). Each is shown with its text and blocks Confirm: the node always
     * rejects it, so there is nothing to acknowledge.
     */
    warnings: ChainNotice[]
    /** Look-alike screening; a look-alike holds Confirm until acknowledged on its own control. */
    recipientSafety: UseRecipientSafetyResult
    scope: ChainScope
    /** The native balance can't cover the send at its worst-case fee. */
    hasFeeShortfall: boolean
    isFeeError: boolean
    retryFee: () => void
    isReady: boolean
    confirm: () => void
    isSubmitting: boolean
    goBack: () => void
}

const ZERO = new Decimal(0)

export const useReviewScreen = (): UseReviewScreenResult => {
    const navigation =
        useNavigation<NativeStackNavigationProp<SendStackParamList>>()
    const { asset, scope, account, senderAddress } = useSendScope()
    const recipient = useSendStore(state => state.recipient)
    const amount = useSendStore(state => state.amount)
    const isMax = useSendStore(state => state.isMax)
    const confirmReview = useSendStore(state => state.confirmReview)
    const isFocused = useIsFocused()

    // Result reads the same query on mount, so it must be cached by the time Confirm is possible.
    const { data: peraAsset } = useSingleAssetDetailsQuery(
        asset?.assetId ?? '',
        scope,
    )
    const nativeAsset = useNativeAsset(scope)
    const isNativeAssetId = useIsNativeAssetId(scope)
    const isNativeSend = !!asset && isNativeAssetId(asset.assetId)
    // Algorand's amount step already sizes the send against its reserve; a
    // chain without a send-flow adapter is checked here against its gas.
    const isFeeCoverageChecked = !sendFlowChainAdapters.has(scope.chainId)
    const isMaxNativeSend = isMax && isFeeCoverageChecked && isNativeSend

    const storedBaseUnitAmount = useMemo(
        () =>
            amount && asset
                ? displayUnitsToBaseUnits(amount, asset.decimals)
                : undefined,
        [amount, asset],
    )
    const {
        feeAmount,
        maxFeeAmount,
        isError: isFeeError,
        refresh: refreshFee,
    } = useSendFeeQuery({
        scope,
        senderAddress,
        assetId: asset?.assetId,
        recipient: recipient ?? undefined,
        amount: storedBaseUnitAmount,
        feePreset: SEND_FEE_PRESET,
        // Nothing on screen uses a quote while processing or showing the result.
        isLive: isFocused,
    })

    const nativeSpendableInput = useMemo(
        () =>
            isFeeCoverageChecked && account
                ? {
                      account,
                      asset: {
                          chainId: scope.chainId,
                          assetId: nativeAsset.assetId,
                      },
                      scope,
                      fee: ZERO,
                  }
                : undefined,
        [isFeeCoverageChecked, account, nativeAsset.assetId, scope],
    )
    const { data: nativeSpendable } =
        useSpendableBalanceQuery(nativeSpendableInput)

    // The amount step sized MAX with the fee it saw; the review re-sizes it to
    // the fee priced here, so a moved fee never leaves a shortfall or extra
    // unspent fee. The fee is priced at the stored amount, which only changes
    // on Confirm, so re-sizing never re-keys the quote.
    const reviewedAmount = useMemo(() => {
        if (!isMaxNativeSend || !asset || !nativeSpendable || !maxFeeAmount) {
            return amount
        }
        return baseUnitsToDisplayUnits(
            Decimal.max(nativeSpendable.max.minus(maxFeeAmount), ZERO),
            asset.decimals,
        )
    }, [isMaxNativeSend, asset, nativeSpendable, maxFeeAmount, amount])
    const baseUnitAmount = useMemo(
        () =>
            reviewedAmount && asset
                ? displayUnitsToBaseUnits(reviewedAmount, asset.decimals)
                : undefined,
        [reviewedAmount, asset],
    )

    const recipientInput = useMemo(
        () =>
            recipient && baseUnitAmount && asset
                ? {
                      recipient,
                      asset: { chainId: asset.chainId, assetId: asset.assetId },
                      amount: baseUnitAmount,
                      scope,
                  }
                : undefined,
        [recipient, baseUnitAmount, asset, scope],
    )
    const { data: recipientWarning, isPending: isRecipientInfoPending } =
        useRecipientWarningQuery(recipientInput)
    const warnings = useMemo(
        () => (recipientWarning ? [recipientWarning] : []),
        [recipientWarning],
    )
    const recipientSafety = useRecipientSafety({
        recipient: recipient ?? undefined,
        senderAddress,
        scope,
    })

    const hasFeeShortfall = useMemo(() => {
        if (
            !isFeeCoverageChecked ||
            !maxFeeAmount ||
            !nativeSpendable ||
            !baseUnitAmount
        ) {
            return false
        }
        const nativeNeeded = isNativeSend
            ? baseUnitAmount.plus(maxFeeAmount)
            : maxFeeAmount
        // A MAX that re-sizes to nothing leaves the whole balance for the fee, which
        // `max < amount + fee` doesn't catch: sending zero would only burn the fee.
        const isEmptyMax = isMaxNativeSend && baseUnitAmount.isZero()
        return isEmptyMax || nativeSpendable.max.lt(nativeNeeded)
    }, [
        isFeeCoverageChecked,
        maxFeeAmount,
        nativeSpendable,
        baseUnitAmount,
        isNativeSend,
        isMaxNativeSend,
    ])
    const isFeeCoveragePending =
        !maxFeeAmount ||
        (isFeeCoverageChecked && (!nativeSpendable || !baseUnitAmount))

    const fee = useMemo(
        () =>
            feeAmount
                ? baseUnitsToDisplayUnits(feeAmount, nativeAsset.decimals)
                : null,
        [feeAmount, nativeAsset.decimals],
    )
    const total = useMemo(() => {
        const sent = reviewedAmount ?? ZERO
        return isNativeSend && fee ? sent.plus(fee) : sent
    }, [reviewedAmount, isNativeSend, fee])

    const isReady = !!(
        account &&
        asset &&
        peraAsset &&
        recipient &&
        reviewedAmount &&
        !isFeeCoveragePending &&
        !hasFeeShortfall &&
        !isRecipientInfoPending &&
        warnings.length === 0 &&
        !recipientSafety.isConfirmBlocked
    )

    // A ref, not state: two taps in one tick both read the state from before either landed.
    const isSubmittingRef = useRef(false)
    const [isSubmitting, setIsSubmitting] = useState(false)
    const wasBlurredRef = useRef(false)
    // Regaining focus after a failed sign re-arms Confirm and re-prices: a build
    // refused for a fee above the one confirmed must not return to the quote it
    // was refused at.
    useEffect(() => {
        if (!isFocused) {
            wasBlurredRef.current = true
            return
        }
        isSubmittingRef.current = false
        setIsSubmitting(false)
        if (wasBlurredRef.current) {
            wasBlurredRef.current = false
            refreshFee()
        }
    }, [isFocused, refreshFee])

    const confirm = useCallback(() => {
        if (isSubmittingRef.current || !isReady || !reviewedAmount) return
        isSubmittingRef.current = true
        setIsSubmitting(true)
        confirmReview(reviewedAmount, maxFeeAmount)
        navigation.navigate('Result')
    }, [isReady, reviewedAmount, confirmReview, maxFeeAmount, navigation])

    return {
        asset,
        recipient,
        amount: reviewedAmount,
        fee,
        nativeSymbol: nativeAsset.unitName ?? '',
        nativeDecimals: nativeAsset.decimals,
        isNativeSend,
        total,
        warnings,
        recipientSafety,
        scope,
        hasFeeShortfall,
        isFeeError,
        retryFee: refreshFee,
        isReady,
        confirm,
        isSubmitting,
        goBack: navigation.goBack,
    }
}
