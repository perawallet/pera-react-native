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
import { useNavigation } from '@react-navigation/native'
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import { logger, type Nullable } from '@perawallet/wallet-core-shared'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { useNetworkStatus } from '@modules/network'
import {
    useCardErrorToast,
    useCardOwnerAccount,
    useCardWithdraw,
} from '../../hooks'
import { toExactAmountText } from '../../utils/usdc'

type UseCardWithdrawStatusScreenResult = {
    /** Where the contract releases the funds: always the card's owner. */
    destinationAccount: Nullable<WalletAccount>
    /** Pending amount formatted, e.g. "25.00". */
    amountDisplay: string
    hasPending: boolean
    isLoading: boolean
    /** It could not be read whether a request is open. */
    isUnavailable: boolean
    isOffline: boolean
    onRetry: () => void
    secondsUntilReady: number
    isReady: boolean
    isCompleting: boolean
    isCancelling: boolean
    onComplete: () => void
    onCancel: () => void
}

/**
 * The wait between the timelocked request and its claim. Both the Complete
 * and Cancel steps live here so the card overview stays free of transient
 * state; either outcome toasts and returns to wherever the user came from.
 */
export const useCardWithdrawStatusScreen =
    (): UseCardWithdrawStatusScreenResult => {
        const navigation = useNavigation()
        const { t } = useLanguage()
        const { successToast } = useToast()
        const { hasInternet } = useNetworkStatus()
        const destinationAccount = useCardOwnerAccount()
        const {
            pending,
            pendingAmount,
            secondsUntilReady,
            isReady,
            isPendingLoading,
            isPendingUnavailable,
            refetchPending,
            complete,
            cancel,
            isCompleting,
            isCancelling,
        } = useCardWithdraw()
        const showError = useCardErrorToast({
            titleKey: i18nKey('peraCard.withdraw.error_title'),
            bodyKey: i18nKey('peraCard.withdraw.error_body'),
            shouldUseBackendMessage: false,
        })

        const amountDisplay = useMemo(
            () => toExactAmountText(pendingAmount),
            [pendingAmount],
        )

        // Shared by complete and cancel: both spend the same pending request.
        const { run: runOnce } = useSingleFlight()

        // Backing out of the signing review is a normal action, not a failure.
        const runStep = useCallback(
            (step: () => Promise<void>, onDone: () => void) =>
                runOnce(async () => {
                    try {
                        await step()
                        onDone()
                        if (navigation.isFocused()) navigation.goBack()
                    } catch (error) {
                        if (error instanceof UserRejectedSigningError) return
                        logger.error('Card withdrawal step failed', { error })
                        await showError(error)
                    }
                }),
            [runOnce, navigation, showError],
        )

        const onComplete = useCallback(() => {
            const amount = amountDisplay
            void runStep(complete, () =>
                successToast(
                    t('peraCard.withdraw.completed_title'),
                    t('peraCard.withdraw.completed_body', { amount }),
                ),
            )
        }, [amountDisplay, runStep, complete, successToast, t])

        const onCancel = useCallback(() => {
            void runStep(cancel, () =>
                successToast(
                    t('peraCard.withdraw.cancelled_title'),
                    t('peraCard.withdraw.cancelled_body'),
                ),
            )
        }, [runStep, cancel, successToast, t])

        return {
            destinationAccount,
            amountDisplay,
            hasPending: pending !== null,
            isLoading: isPendingLoading,
            isUnavailable: isPendingUnavailable,
            isOffline: !hasInternet,
            onRetry: refetchPending,
            secondsUntilReady,
            isReady,
            isCompleting,
            isCancelling,
            onComplete,
            onCancel,
        }
    }
