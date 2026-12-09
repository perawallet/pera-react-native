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
    isPqEnterpriseAccount,
    accountKindIdOf,
    resolveAuthAccount,
    useAccountBalancesInvalidator,
    useAllAccounts,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import { useAssetsQuery } from '@perawallet/wallet-core-assets'
import {
    type SendTransactionParams,
    useTransactionSendFlow,
} from '@perawallet/wallet-core-transactions'
import {
    SubmissionError,
    UserRejectedSigningError,
    useSigningEvent,
} from '@perawallet/wallet-core-signing'
import {
    isRetryableError,
    reportCodeOf,
    toError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { ledgerAppNameFor } from '@perawallet/wallet-core-hardware-wallet'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import { bottomSheetNotifier } from '@components/core'
import { navigateToAccountHistory } from '@modules/deeplink/core'
import { usePqeTransferRequest } from '@modules/pq-enterprise'
import { useSendFunds, useSendScope } from '@modules/transactions/hooks'
import { trackEvent, TransactionsEvent, AnalyticsMetadataKey } from '@analytics'
import { useErrorToast } from '@hooks/useErrorToast'
import { useLanguage } from '@hooks/useLanguage'
import { useTransactionOutcomeHaptics } from '@hooks/useTransactionOutcomeHaptics'
import {
    clearTabResumeIntent,
    completeTabResume,
    registerTabResumeIntent,
} from '@utils/tabResumeIntent'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds/types'

const UNCLASSIFIED_FAILURE_CODE = 'unclassified'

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
        const accountKindId = useMemo(
            () =>
                selectedAccount
                    ? accountKindIdOf(selectedAccount, scope.chainId)
                    : undefined,
            [selectedAccount, scope.chainId],
        )
        const { t } = useLanguage()
        const allAccounts = useAllAccounts()
        const { showError } = useErrorToast()
        const { handleSubmitError } = useTransactionOutcomeHaptics()
        const { invalidate: invalidateAccountBalances } =
            useAccountBalancesInvalidator()

        const { execute } = useTransactionSendFlow(scope)
        const { requestTransfer, openApprovals } = usePqeTransferRequest()

        // Multisig propose returns via the `proposed` transport result instead
        // of resolving the algod submission Promise — `execute()` never settles
        // in that case. Subscribe to the signing event bus and exit the
        // send-funds flow so the PendingSignaturesBottomSheet (opened by
        // useMultisigProposeListener on the same event) can take over.
        const hasExitedRef = useRef(false)
        // The submit effect below runs once, so it reads the latest callback here.
        const onFinishedRef = useRef(onFinished)
        onFinishedRef.current = onFinished
        const proposeReceivedRef = useRef(false)

        useSigningEvent(
            event =>
                event.type === 'transport-result' &&
                event.result.type === 'proposed',
            () => {
                proposeReceivedRef.current = true
                if (hasExitedRef.current) return
                if (!onFinished) return
                hasExitedRef.current = true
                onFinished()
            },
        )

        useEffect(() => {
            // Re-fire when onFinished becomes available after a propose event
            // arrived early — avoids stranding the screen with a consumed
            // propose result.
            if (!proposeReceivedRef.current) return
            if (hasExitedRef.current) return
            if (!onFinished) return
            hasExitedRef.current = true
            onFinished()
        }, [onFinished])

        useEffect(() => {
            const subscription = BackHandler.addEventListener(
                'hardwareBackPress',
                () => true,
            )

            // The custodian builds and signs a PQ Enterprise transfer once the
            // workspace approves it, so the send ends at the request and the
            // approvals screen takes over.
            if (selectedAccount && isPqEnterpriseAccount(selectedAccount)) {
                if (!selectedAsset || !amount || !destination) {
                    navigation.goBack()
                    return () => subscription.remove()
                }
                requestTransfer({
                    account: selectedAccount,
                    scope,
                    asset: selectedAsset,
                    amount,
                    destination,
                })
                    .then(isRequested => {
                        if (!isRequested) {
                            navigation.goBack()
                            return
                        }
                        onFinishedRef.current?.()
                        openApprovals(selectedAccount.id)
                    })
                    .catch(error => {
                        handleSubmitError(error)
                        showError(error, undefined, {
                            notifier: bottomSheetNotifier.current ?? undefined,
                        })
                        navigation.goBack()
                    })
                return () => subscription.remove()
            }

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

            execute({
                params: sendParams,
            })
                .then(txId => {
                    trackEvent(TransactionsEvent.Complete, {
                        [AnalyticsMetadataKey.AssetId]: selectedAssetId ?? '',
                        [AnalyticsMetadataKey.Amount]: amount?.toNumber() ?? 0,
                        [AnalyticsMetadataKey.TransactionId]: txId,
                        [AnalyticsMetadataKey.AccountType]: accountKindId,
                        [AnalyticsMetadataKey.ChainId]: scope.chainId,
                    })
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
                    if (error instanceof UserRejectedSigningError) {
                        // Silent navigation back — user already saw the overlay's cancel button.
                        navigation.goBack()
                        return
                    }
                    handleSubmitError(error)
                    trackEvent(TransactionsEvent.Failed, {
                        [AnalyticsMetadataKey.ChainId]: scope.chainId,
                        [AnalyticsMetadataKey.ErrorCode]:
                            reportCodeOf(error) ?? UNCLASSIFIED_FAILURE_CODE,
                        [AnalyticsMetadataKey.IsRetryable]: isRetryableError(
                            toError(error),
                        ),
                    })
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
