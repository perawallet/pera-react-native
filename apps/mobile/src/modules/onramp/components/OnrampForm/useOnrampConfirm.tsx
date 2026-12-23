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

import { useCallback, useRef, useState } from 'react'
import type { Decimal } from 'decimal.js'
import { addressOn, getSelectedAccount } from '@perawallet/wallet-core-accounts'
import {
    fundFunnel,
    useCreateRampOrderMutation,
    useEnsureRampDestination,
    useOnramp,
    isRampQuoteExpired,
    isRampQuoteOrdered,
    isRampQuoteGoneError,
    toOnrampUserMessage,
    rampTokenAsset,
    RampAttestationRequiredError,
    RampSharedAccountUnfundedError,
    RampSponsorUnavailableError,
    type FundBlockReason,
    type RampPair,
    type RampQuote,
} from '@perawallet/wallet-core-onramp'
import {
    isConnectivityError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { openValidatedBrowserUrl } from '@modules/webview'
import { useLanguage } from '@hooks/useLanguage'
import { useToast } from '@hooks/useToast'
import { usePreferenceFlag } from '@hooks/usePreferenceFlag'
import { UserPreferences } from '@constants/user-preferences'
import { useOnrampAccount } from '@modules/onramp/hooks/useOnrampAccount'
import { OnrampOrderDetailsContent } from '../OnrampOrderDetailsContent'
import { OnrampTermsContent } from '../OnrampTermsContent'
import { buildPendingXoHistoryItem } from './onrampFormHelpers'
import { useOnrampOptIn } from './useOnrampOptIn'

type UseOnrampConfirmParams = {
    selectedPair: Nullable<RampPair>
    selectedQuote: Nullable<RampQuote>
    /** Display units; null when no valid amount is entered. */
    sourceAmount: Nullable<Decimal>
    destinationAmount: Nullable<Decimal>
    isMeld: boolean
    /** Re-fetches quotes when the selected one has expired. */
    refreshQuotes: () => void
    /** Switch the screen to the History tab (after an XO order is placed). */
    onNavigateToHistory?: () => void
}

type UseOnrampConfirmResult = {
    isConfirming: boolean
    handleConfirm: () => Promise<void>
}

const fundBlockReasonOf = (error: unknown): Nullable<FundBlockReason> => {
    if (isRampQuoteGoneError(error)) return 'quote_expired'
    if (error instanceof RampSponsorUnavailableError) {
        return 'sponsor_unavailable'
    }
    if (error instanceof RampSharedAccountUnfundedError) {
        return 'shared_account_unfunded'
    }
    if (error instanceof RampAttestationRequiredError) return 'attestation'
    return null
}

/**
 * Owns the "Buy" flow: the one-time Terms gate, destination opt-in (with its
 * confirmation sheet), order creation, any opt-in the order still asks for, and
 * post-order routing (Meld widget vs the XO review sheet). Split out of
 * `useOnrampForm` so each concern reads on its own.
 */
export const useOnrampConfirm = ({
    selectedPair,
    selectedQuote,
    sourceAmount,
    destinationAmount,
    isMeld,
    refreshQuotes,
    onNavigateToHistory,
}: UseOnrampConfirmParams): UseOnrampConfirmResult => {
    const { t } = useLanguage()
    const { scope, address: selectedAccountAddress } = useOnrampAccount()
    const { rememberDepositInstructions } = useOnramp()
    const { request: requestBottomSheet } = useBottomSheet()
    const { errorToast, infoToast } = useToast()
    const { isSet: isTermsAccepted, set: markTermsAccepted } =
        usePreferenceFlag(UserPreferences.onrampXoTermsAccepted)
    const { mutateAsync: createOrder } = useCreateRampOrderMutation()
    const { ensureCanReceive } = useEnsureRampDestination(
        scope?.chainId ?? null,
    )
    const { confirmOptIn, completeOrderOptIn } =
        useOnrampOptIn(ensureCanReceive)

    const [isConfirming, setIsConfirming] = useState(false)
    // State lags a second tap in the same tick, which would order one quote twice.
    const isConfirmInFlightRef = useRef(false)

    const requote = useCallback(() => {
        refreshQuotes()
        infoToast(
            t('onramp.form.quote_refreshed_title'),
            t('onramp.form.quote_refreshed_body'),
        )
    }, [refreshQuotes, infoToast, t])

    const confirm = useCallback(async () => {
        if (
            !selectedPair ||
            !selectedQuote ||
            sourceAmount === null ||
            !selectedAccountAddress ||
            scope === null
        ) {
            return
        }

        const fundRun = fundFunnel.submitted(scope.chainId, selectedQuote)

        // First XO (crypto→crypto) order requires a one-time Terms acceptance.
        // Gate runs BEFORE setIsConfirming(true) so the button isn't stuck in a
        // loading state while the sheet is open, and so an early return on
        // dismiss leaves isConfirming untouched.
        if (!isMeld && !isTermsAccepted) {
            const accepted = await requestBottomSheet<boolean>({
                contents: <OnrampTermsContent />,
                options: { size: 'auto', enablePanDownToClose: true },
            })
            if (!accepted) {
                fundRun.blocked('cancelled')
                return
            }
            markTermsAccepted()
        }

        setIsConfirming(true)
        let isPlacingOrder = false
        try {
            // v2 safety: re-read the selected account at call time in case it
            // changed (or was removed) since the form first rendered.
            const currentAccount = getSelectedAccount()
            const currentAddress =
                (currentAccount
                    ? addressOn(currentAccount, scope)
                    : undefined) ?? selectedAccountAddress

            // The router fills the order from the quote's destination account,
            // so an account switched since the quote was made must not order.
            if (currentAddress !== selectedAccountAddress) {
                fundRun.blocked('unknown')
                return
            }

            // Preparing an account can submit an opt-in. Refresh first if
            // the quote already expired, including while accepting Terms, or
            // if an earlier confirm already ordered it (the router would 409).
            if (
                isRampQuoteExpired(selectedQuote) ||
                isRampQuoteOrdered(selectedQuote)
            ) {
                fundRun.blocked('quote_expired')
                requote()
                return
            }

            // The destination has no asset on this network, so there is
            // nothing to prepare or fund: bail out quietly.
            const destinationAsset = rampTokenAsset(
                selectedPair.destinationToken,
                scope,
            )
            if (destinationAsset === null) {
                fundRun.blocked('unavailable')
                return
            }

            // Preparation (an asset opt-in, say) MUST resolve before the
            // order is created. The user confirms it via the standard opt-in
            // sheet — with a 0 fee when it is sponsored (fee-delegated).
            // Declining cancels the whole order quietly.
            const canReceive = await ensureCanReceive({
                address: currentAddress,
                scope,
                assetId: destinationAsset.assetId,
                confirm: context =>
                    confirmOptIn(currentAddress, scope, context),
            })
            if (!canReceive) {
                fundRun.blocked('cancelled')
                return
            }

            // The opt-in confirmation can outlast the quote.
            if (isRampQuoteExpired(selectedQuote)) {
                fundRun.blocked('quote_expired')
                requote()
                return
            }

            isPlacingOrder = true
            const order = await createOrder({
                scope,
                quoteId: selectedQuote.quoteId,
            })
            isPlacingOrder = false
            if (!(await completeOrderOptIn(order, scope))) {
                fundRun.blocked('cancelled')
                return
            }

            if (order.kind === 'meld') {
                // Meld's KYC/payment widget must run in the OS browser, not an
                // in-app webview — the webview blocks some of the provider
                // payment flows (matching the web app, which opens the system
                // browser here).
                if (openValidatedBrowserUrl(order.checkoutUrl)) {
                    fundRun.handedOff(order.orderId)
                } else {
                    fundRun.blocked('unavailable')
                }
            } else {
                // The router's order items carry no deposit address, so the
                // History tab can only show the pay-in details of an order
                // whose instructions this device kept.
                rememberDepositInstructions(order.orderId, order.deposit)
                // A freshly-placed XO order is a pending history entry — render
                // the shared order-details sheet (titled "Swap Review").
                const reviewItem = buildPendingXoHistoryItem(
                    order,
                    selectedPair,
                    selectedQuote.sourceAmount,
                    destinationAmount,
                    currentAddress,
                    new Date().toISOString(),
                )
                fundRun.handedOff(order.orderId)
                await requestBottomSheet({
                    contents: (
                        <OnrampOrderDetailsContent
                            item={reviewItem}
                            title={t('onramp.order_review.xo_title')}
                        />
                    ),
                    options: {
                        size: 'modal',
                        enablePanDownToClose: false,
                        enableCloseOnBackdropPress: false,
                        autoCreateContainer: false,
                    },
                })
                // The order is now pending — surface it in History once the
                // user closes the review.
                onNavigateToHistory?.()
            }
        } catch (error) {
            const blockReason = fundBlockReasonOf(error)
            if (blockReason === null && isPlacingOrder) fundRun.failed()
            else {
                fundRun.blocked(
                    blockReason ??
                        (isConnectivityError(error)
                            ? 'unavailable'
                            : 'opt_in_failed'),
                )
            }

            if (isRampQuoteGoneError(error)) {
                requote()
            } else if (isConnectivityError(error)) {
                errorToast(
                    t('errors.network.no_connection.title'),
                    t('errors.network.no_connection.body'),
                )
            } else if (error instanceof RampSponsorUnavailableError) {
                errorToast(
                    t('errors.fee_delegation.unavailable.title'),
                    t('errors.fee_delegation.unavailable.body'),
                )
            } else if (error instanceof RampSharedAccountUnfundedError) {
                errorToast(
                    t('errors.fee_delegation.shared_account.title'),
                    t('errors.fee_delegation.shared_account.body'),
                )
            } else {
                errorToast(
                    '',
                    toOnrampUserMessage(error) ?? t('errors.general.body'),
                )
            }
        } finally {
            setIsConfirming(false)
        }
    }, [
        selectedPair,
        selectedQuote,
        sourceAmount,
        destinationAmount,
        selectedAccountAddress,
        scope,
        isMeld,
        rememberDepositInstructions,
        isTermsAccepted,
        markTermsAccepted,
        ensureCanReceive,
        confirmOptIn,
        createOrder,
        completeOrderOptIn,
        requestBottomSheet,
        errorToast,
        requote,
        onNavigateToHistory,
        t,
    ])

    const handleConfirm = useCallback(async () => {
        if (isConfirmInFlightRef.current) return
        isConfirmInFlightRef.current = true
        try {
            await confirm()
        } finally {
            isConfirmInFlightRef.current = false
        }
    }, [confirm])

    return { isConfirming, handleConfirm }
}
