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
import { i18nKey } from '@perawallet/wallet-core-chain-contract'
import { isCardOutcomeUnknown } from '@perawallet/wallet-core-card'
import type { WalletAccount } from '@perawallet/wallet-core-accounts'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { UserRejectedSigningError } from '@perawallet/wallet-core-signing'
import { useSingleFlight } from '@hooks/useSingleFlight'
import { useBottomSheetResult } from '@modules/bottom-sheet'
import {
    useCardErrorToast,
    useCardEscrowBalance,
    useCardOwnerAccount,
    useCardWithdraw,
} from '../../hooks'
import { toExactAmountText } from '../../utils/usdc'

type UseCardWithdrawConfirmationSheetParams = {
    /** Withdraw amount in display units (whole USDC). */
    amount: Decimal
}

type UseCardWithdrawConfirmationSheetResult = {
    /** Amount formatted for display, e.g. "25.50". */
    amountDisplay: string
    destinationAccount: Nullable<WalletAccount>
    /** True while the request is being signed and submitted. */
    isWithdrawing: boolean
    /** True while reading whether an earlier request is still open. */
    isConfirmDisabled: boolean
    onConfirm: () => void
    onClose: () => void
}

/**
 * Owns the `withdrawalRequest` call for the confirmation sheet so the pending
 * state lives on the sheet's button. Success resolves the sheet; a failure
 * surfaces a toast and keeps it open for a retry, unless the request was sent
 * and may still land, which closes it; backing out of the signing
 * review is a normal action and does neither.
 */
export const useCardWithdrawConfirmationSheet = ({
    amount,
}: UseCardWithdrawConfirmationSheetParams): UseCardWithdrawConfirmationSheetResult => {
    const { resolve, dismiss } = useBottomSheetResult<'confirm'>()
    const {
        request,
        isRequesting,
        pending,
        isPendingLoading,
        isPendingUnavailable,
        refetchPending,
    } = useCardWithdraw()
    const { balance: cardBalance } = useCardEscrowBalance()
    const destinationAccount = useCardOwnerAccount()
    const showError = useCardErrorToast({
        titleKey: i18nKey('peraCard.withdraw.error_title'),
        bodyKey: i18nKey('peraCard.withdraw.error_body'),
        shouldUseBackendMessage: false,
    })

    const amountDisplay = useMemo(() => toExactAmountText(amount), [amount])

    const confirm = useCallback(async () => {
        if (isPendingLoading) return
        if (isPendingUnavailable) {
            refetchPending()
            await showError(null)
            return
        }
        // The screen validated everything, but the sheet mounts its own
        // subscribers which can refetch a lower balance or a request that
        // landed meanwhile, so re-check rather than let the contract assert.
        if (
            !destinationAccount ||
            pending !== null ||
            amount.lte(0) ||
            cardBalance === null ||
            amount.gt(cardBalance)
        ) {
            await showError(null)
            return
        }
        try {
            await request(amount)
            resolve('confirm')
        } catch (error) {
            if (error instanceof UserRejectedSigningError) return
            await showError(error)
            // Left open, the sheet would call the request a failure once it lands.
            if (isCardOutcomeUnknown(error)) dismiss()
        }
    }, [
        destinationAccount,
        pending,
        isPendingLoading,
        isPendingUnavailable,
        refetchPending,
        amount,
        cardBalance,
        request,
        resolve,
        dismiss,
        showError,
    ])

    const { run: runOnce } = useSingleFlight()

    const onConfirm = useCallback(() => {
        void runOnce(confirm)
    }, [runOnce, confirm])

    return {
        amountDisplay,
        destinationAccount,
        isWithdrawing: isRequesting,
        isConfirmDisabled: isPendingLoading,
        onConfirm,
        onClose: dismiss,
    }
}
