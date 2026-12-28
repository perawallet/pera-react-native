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

import { useEffect, useMemo, useRef } from 'react'
import { BackHandler } from 'react-native'

import {
    chainAccountOf,
    hardwareDeviceNameOf,
    isHardwareWalletAccount,
    resolveAuthAccount,
    useAccountBalancesInvalidator,
    useAllAccounts,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import { useInboxInvalidator } from '@perawallet/wallet-core-messages'
import {
    watchConsent,
    track,
    type FailureReason,
} from '@perawallet/wallet-core-device'
import {
    type SendTransactionParams,
    useTransactionSendFlow,
} from '@perawallet/wallet-core-transactions'
import {
    SubmissionError,
    SignRequestProposedError,
    UserRejectedSigningError,
} from '@perawallet/wallet-core-signing'
import { assetKindOf } from '@perawallet/wallet-core-swaps'
import { ProposalOutcomeUnknownError } from '@perawallet/wallet-core-multisig'
import type { Nullable } from '@perawallet/wallet-core-shared'
import { ledgerAppNameFor } from '@perawallet/wallet-core-hardware-wallet'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import { bottomSheetNotifier } from '@components/core'
import {
    navigateToAccountHistory,
    navigateToInbox,
} from '@modules/deeplink/core'
import { useSendFunds, useSendScope } from '@modules/transactions/hooks'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import {
    clearTabResumeIntent,
    completeTabResume,
    registerTabResumeIntent,
} from '@utils/tabResumeIntent'
import { submitFailureReasonOf } from '@utils/submitFailureReason'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds/types'

export type UseTransactionProcessingScreenResult = {
    /** True when the sender is a hardware-wallet account; selects copy. */
    isHardwareSender: boolean
    /** The hardware device's display name when known, otherwise null. */
    hardwareDeviceName: Nullable<string>
    /** The device app the send's chain opens; null unless `isHardwareSender`. */
    ledgerAppName: Nullable<string>
    isAwaitingConfirmation: boolean
    networkName: string
}

export const useTransactionProcessingScreen =
    (): UseTransactionProcessingScreenResult => {
        const scope = useSendScope()
        const descriptor = getChainDescriptor(scope.chainId)
        const isAwaitingConfirmation = !descriptor.protocol.confirmsOnSubmit
        const navigation =
            useNavigation<StackNavigationProp<SendFundsStackParamList>>()
        const {
            selectedAssetId,
            amount,
            destination,
            note,
            sendMode,
            assetInboxQuote,
            isCloseAccount,
            feePreset,
            confirmedMaxFee,
            onFinished,
        } = useSendFunds()

        const assetIDs = useMemo(
            () => (selectedAssetId ? [selectedAssetId] : []),
            [selectedAssetId],
        )
        const { data: assets } = useAssetsQuery(scope, assetIDs)
        const selectedAsset = useMemo(() => {
            if (!selectedAssetId) return undefined
            return assets.get(selectedAssetId)
        }, [selectedAssetId, assets])
        const selectedAccount = useSelectedAccount()
        const { t } = useLanguage()
        const allAccounts = useAllAccounts()
        const { showError } = useErrorToast()
        const { handleSubmitError } = useTransactionOutcomeHaptics()
        const { invalidate: invalidateAccountBalances } =
            useAccountBalancesInvalidator()
        const { invalidate: invalidateInbox } = useInboxInvalidator()

        const { execute } = useTransactionSendFlow(scope)

        // The submit effect below runs once, so it reads the latest callback here.
        const onFinishedRef = useRef(onFinished)
        onFinishedRef.current = onFinished

        useEffect(() => {
            const subscription = BackHandler.addEventListener(
                'hardwareBackPress',
                () => true,
            )

            const sendParams = {
                sendMode,
                sender: selectedAccount,
                receiver: destination,
                asset: selectedAsset,
                amount,
                note,
                isCloseAccount,
                feePreset,
                maxFee: confirmedMaxFee,
                assetInboxQuote,
            } as SendTransactionParams

            // A Bluetooth Ledger in the extension popup can't sign; this lets
            // the tab it opens reopen the send. Closing an account is left out:
            // it should be a deliberate fresh start.
            if (
                selectedAccount &&
                selectedAssetId &&
                destination &&
                amount &&
                !isCloseAccount
            ) {
                registerTabResumeIntent({
                    flow: 'send',
                    chainId: scope.chainId,
                    accountAddress:
                        chainAccountOf(selectedAccount, scope.chainId)
                            ?.address ?? '',
                    assetId: selectedAssetId,
                    destination,
                    amount: amount.toString(),
                    note: note || undefined,
                })
            }

            const hasConsentHeld = watchConsent()
            const reportFailure = (reason: FailureReason) => {
                if (hasConsentHeld()) {
                    track('send_fail', { chain_id: scope.chainId, reason })
                }
            }

            execute({
                params: sendParams,
            })
                .then(txId => {
                    if (hasConsentHeld()) {
                        track('send_complete', {
                            chain_id: scope.chainId,
                            asset_in_kind:
                                selectedAsset &&
                                assetKindOf({
                                    ref: {
                                        ...scope,
                                        assetId: selectedAsset.assetId,
                                    },
                                    crossChainAssetGroup:
                                        selectedAsset.peraMetadata
                                            ?.crossChainAssetGroup ?? null,
                                }),
                        })
                    }
                    invalidateAccountBalances()
                    navigation.replace('TransactionSuccess', {
                        transactionId: txId,
                    })
                    completeTabResume(
                        isAwaitingConfirmation
                            ? {
                                  title: t('send_funds.success.pending_title'),
                                  body: t(
                                      'send_funds.success.pending_subtitle',
                                      {
                                          network: descriptor.displayName,
                                      },
                                  ),
                              }
                            : {
                                  title: t('send_funds.success.title'),
                                  body: t('send_funds.success.subtitle', {
                                      network: descriptor.displayName,
                                  }),
                              },
                    )
                })
                .catch(error => {
                    if (error instanceof SignRequestProposedError) {
                        onFinishedRef.current?.()
                        return
                    }
                    if (error instanceof UserRejectedSigningError) {
                        reportFailure('cancelled')
                        // Silent navigation back — user already saw the overlay's cancel button.
                        navigation.goBack()
                        return
                    }
                    handleSubmitError(error)
                    reportFailure(submitFailureReasonOf(error))
                    // No node answered: the send may still land, and Confirm would send it twice.
                    // Any other unknown outcome keeps the notice and the way back to Confirm.
                    if (
                        error instanceof SubmissionError &&
                        error.classification === 'unknown-outcome' &&
                        error.isUnanswered
                    ) {
                        showError(error)
                        onFinishedRef.current?.()
                        navigateToAccountHistory()
                        return
                    }
                    // Confirm would rebuild it as a second request to sign.
                    if (error instanceof ProposalOutcomeUnknownError) {
                        showError(error)
                        onFinishedRef.current?.()
                        // The inbox polls only once it lists a request, so it would open without this one.
                        invalidateInbox()
                        navigateToInbox()
                        return
                    }
                    showError(error, undefined, {
                        notifier: bottomSheetNotifier.current ?? undefined,
                    })
                    navigation.goBack()
                })
                .finally(clearTabResumeIntent)

            return () => subscription.remove()
            // Mount-only: this effect must submit exactly once. Do not add
            // anything to this array — a re-run means a duplicate send.
            // eslint-disable-next-line react-hooks/exhaustive-deps
        }, [])

        // The device prompt comes from the account that actually signs — the
        // AUTH account for rekeyed senders (rekeyed-to-Ledger, undo-rekey) —
        // so the processing copy must match the machine-driven Ledger
        // overlay. A broken rekey chain falls back to the sender itself.
        const signingAccount = useMemo(() => {
            if (!selectedAccount) return undefined
            try {
                return resolveAuthAccount(
                    selectedAccount,
                    allAccounts,
                    scope.chainId,
                )
            } catch {
                return selectedAccount
            }
        }, [selectedAccount, allAccounts, scope.chainId])

        const isHardwareSender =
            !!signingAccount && isHardwareWalletAccount(signingAccount)
        const hardwareDeviceName = signingAccount
            ? hardwareDeviceNameOf(signingAccount)
            : null

        const ledgerAppName = useMemo(
            () => (isHardwareSender ? ledgerAppNameFor(scope.chainId) : null),
            [isHardwareSender, scope.chainId],
        )

        return {
            isHardwareSender,
            hardwareDeviceName,
            ledgerAppName,
            isAwaitingConfirmation,
            networkName: descriptor.displayName,
        }
    }
