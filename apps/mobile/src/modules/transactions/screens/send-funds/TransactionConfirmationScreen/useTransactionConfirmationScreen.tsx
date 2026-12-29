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

import {
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ComponentType,
} from 'react'
import { Decimal } from 'decimal.js'
import {
    chainAccountOf,
    useAccountAssetBalanceQuery,
    useSelectedAccount,
    useSignerFor,
    usesNonPrimaryScheme,
    type AssetWithAccountBalance,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    isCollectible,
    toWholeUnits,
    useAssetsQuery,
    useIsNativeAssetId,
    useNativeAsset,
    type PeraAsset,
} from '@perawallet/wallet-core-assets'
import {
    type Maybe,
    type Nullable,
    type Optional,
    displayUnitsToBaseUnits,
    formatCurrency,
    ZERO_DECIMAL,
} from '@perawallet/wallet-core-shared'
import {
    addressCodecs,
    type ChainScope,
    type FeeEstimate,
    type FeePreset,
} from '@perawallet/wallet-core-chain-contract'
import {
    chainDisplayNameOf,
    getChainDescriptor,
} from '@perawallet/wallet-core-chain-shared'
import {
    sendFlowChainAdapters,
    useRecipientWarningQuery,
    useSendFeeQuery,
    useSpendableBalanceQuery,
    type ChainNotice,
} from '@perawallet/wallet-core-transactions'
import { bottomSheetNotifier } from '@components/core'
import { resolvePrecision } from '@components/CurrencyAmount'
import { useCapability } from '@hooks/useCapability'
import { useToast } from '@hooks/useToast'
import {
    useRecipientSafety,
    useSendFunds,
    useSendScope,
    type UseRecipientSafetyResult,
} from '@modules/transactions/hooks'
import { useBottomSheet } from '@modules/bottom-sheet'
import { chainUiFor } from '@modules/chain-ui'
import type { SendTrailingSectionProps } from '@modules/transactions/types/send-confirmation-display'
import { AddNoteContent } from '@modules/transactions/components/send-funds/AddNoteContent'
import { RecipientAddressContent } from '@modules/transactions/components/send-funds/RecipientAddressContent'
import { useIsFocused, useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds/types'
import { useLanguage } from '@hooks/useLanguage'
import { useRepeatSendGate } from '../useRepeatSendGate'
import { useSendTotal, type UseSendTotalResult } from './useSendTotal'
import { feeErrorCopy } from '@modules/transactions/utils/feeErrorCopy'
import { useNetworkStatus } from '@modules/network'

type useTransactionConfirmationScreenResult = {
    asset: Maybe<PeraAsset>
    amount: Optional<Decimal>
    destination: Optional<string>
    selectedAccount: Nullable<WalletAccount>
    selectedAssetId: Optional<string>
    scope: ChainScope
    /** The asset and network being sent; unset until the asset resolves. */
    title: Optional<string>
    feePresets: Optional<FeeEstimate['presets']>
    selectedFeePreset: Optional<FeePreset>
    canChooseFeePreset: boolean
    isFeePending: boolean
    setFeePresetId: (presetId: string) => void
    isQuantumFee: boolean
    currentBalance: Nullable<AssetWithAccountBalance>
    currentBalancePending: boolean
    note: Optional<string>
    TrailingSection: Optional<ComponentType<SendTrailingSectionProps>>
    openNote: () => void
    openRecipientAddress: () => void
    handleConfirm: () => Promise<void>
    isCollectible: boolean
    isReady: boolean
    isCloseAccount: boolean
    recipientWarning: Optional<ChainNotice>
    isRecipientInfoPending: boolean
    recipientSafety: UseRecipientSafetyResult
    isSigning: boolean
    /** The amount plus its fee. */
    total: UseSendTotalResult
    /** Set while the native balance can't cover the send at the selected preset's worst-case fee. */
    feeShortfall: Optional<{ title: string; body: string }>
    /** True while the fee coverage check still waits on the fee or the native balance. */
    isFeeCoveragePending: boolean
    /** Set while the fee couldn't be estimated; Confirm stays disabled meanwhile. */
    feeError: Optional<FeeErrorNotice>
    retryFee: () => void
}

type FeeErrorNotice = {
    title: string
    body: string
    canRetry: boolean
    isRetrying: boolean
}

export const useTransactionConfirmationScreen =
    (): useTransactionConfirmationScreenResult => {
        const scope = useSendScope()
        const navigation =
            useNavigation<StackNavigationProp<SendFundsStackParamList>>()
        const {
            selectedAssetId,
            amount,
            destination,
            note,
            isCloseAccount,
            feePresetId,
            isMaxAmount,
            setAmount,
            setConfirmedMaxFee,
            setFeePresetId,
        } = useSendFunds()
        const { t, currentLanguage } = useLanguage()

        const assetIDs = useMemo(
            () => (selectedAssetId ? [selectedAssetId] : []),
            [selectedAssetId],
        )
        const { data: assets } = useAssetsQuery(scope, assetIDs)
        const asset = useMemo(() => {
            if (!selectedAssetId) return null
            return assets.get(selectedAssetId)
        }, [selectedAssetId, assets])

        const selectedAccount = useSelectedAccount()
        const { errorToast } = useToast()
        const { request: requestBottomSheet } = useBottomSheet()
        const { confirmRepeatSend } = useRepeatSendGate()

        const selectedAddress = selectedAccount
            ? chainAccountOf(selectedAccount, scope.chainId)?.address
            : undefined
        const storedBaseUnitAmount = useMemo(
            () =>
                amount && asset
                    ? displayUnitsToBaseUnits(amount, asset.decimals)
                    : undefined,
            [amount, asset],
        )
        const isFocused = useIsFocused()
        const nativeAsset = useNativeAsset(scope)
        const isNativeAssetId = useIsNativeAssetId(scope)
        // With a send-flow adapter the amount step already sizes a native send
        // against its reserve, but holds nothing back for an asset send's fee.
        const isFeeCoverageChecked =
            !sendFlowChainAdapters.has(scope.chainId) ||
            !isNativeAssetId(selectedAssetId)
        const isMaxNativeSend =
            isMaxAmount &&
            isFeeCoverageChecked &&
            isNativeAssetId(selectedAssetId)
        const {
            feeAmount,
            maxFeeAmount,
            presets: feePresets,
            selectedPreset: selectedFeePreset,
            canChoosePreset: canChooseFeePreset,
            isPending: isFeePending,
            isError: isFeeError,
            error: feeEstimateError,
            isRetrying: isFeeRetrying,
            refresh: refreshFee,
        } = useSendFeeQuery({
            scope,
            senderAddress: selectedAddress,
            assetId: selectedAssetId,
            recipient: destination,
            amount: storedBaseUnitAmount,
            feePresetId,
            // Nothing on screen uses a quote while processing, signing or showing the result.
            isLive: isFocused,
        })

        const nativeSpendableInput = useMemo(
            () =>
                isFeeCoverageChecked && selectedAccount
                    ? {
                          account: selectedAccount,
                          asset: {
                              chainId: scope.chainId,
                              assetId: nativeAsset.assetId,
                          },
                          scope,
                          fee: ZERO_DECIMAL,
                      }
                    : undefined,
            [isFeeCoverageChecked, selectedAccount, nativeAsset.assetId, scope],
        )
        const {
            data: nativeSpendable,
            isError: isSpendableError,
            refresh: refreshSpendable,
        } = useSpendableBalanceQuery(nativeSpendableInput)

        // The amount step sized MAX at the stored preset; the review re-sizes it to the one picked
        // here, so switching never leaves a shortfall or extra unspent fee. The fee is priced at
        // the stored amount, which only changes on Confirm, so re-sizing never re-keys the quote.
        const reviewedAmount = useMemo(() => {
            if (
                !isMaxNativeSend ||
                !asset ||
                !nativeSpendable ||
                !maxFeeAmount
            ) {
                return amount
            }
            return toWholeUnits(
                Decimal.max(
                    nativeSpendable.max.minus(maxFeeAmount),
                    ZERO_DECIMAL,
                ),
                asset,
            )
        }, [isMaxNativeSend, asset, nativeSpendable, maxFeeAmount, amount])
        const baseUnitAmount = useMemo(
            () =>
                reviewedAmount && asset
                    ? displayUnitsToBaseUnits(reviewedAmount, asset.decimals)
                    : undefined,
            [reviewedAmount, asset],
        )
        const sendConfirmation = chainUiFor(
            getChainDescriptor(scope.chainId).family,
            scope.chainId,
        ).sendConfirmation

        // The quantum fee premium is driven by the effective signer (resolving
        // one rekey hop), matching the fee-multiplier logic — not the raw sender.
        // Platform part only: an existing quantum account still pays the
        // premium after remote config switches `quantumAccounts` off.
        const isQuantumEnabled = useCapability({ platform: 'quantum' })
        const signer = useSignerFor(selectedAddress, scope.chainId)
        const isQuantumFee =
            isQuantumEnabled &&
            signer !== null &&
            usesNonPrimaryScheme(signer, scope.chainId)

        const openNote = useCallback(() => {
            void requestBottomSheet({
                contents: <AddNoteContent />,
                options: {
                    size: 'auto',
                    enablePanDownToClose: true,
                    autoCreateContainer: false,
                },
            })
        }, [requestBottomSheet])

        const openRecipientAddress = useCallback(() => {
            if (!destination) return
            void requestBottomSheet({
                contents: (
                    <RecipientAddressContent
                        address={addressCodecs
                            .get(scope.chainId)
                            .normalize(destination)}
                    />
                ),
                options: {
                    size: 'auto',
                    enablePanDownToClose: true,
                    autoCreateContainer: false,
                },
            })
        }, [requestBottomSheet, destination, scope.chainId])

        const { data: currentBalance, isPending: currentBalancePending } =
            useAccountAssetBalanceQuery(
                selectedAccount ?? undefined,
                selectedAssetId,
                scope,
            )

        const recipientInput = useMemo(
            () =>
                destination && baseUnitAmount && selectedAssetId
                    ? {
                          recipient: destination,
                          asset: {
                              chainId: scope.chainId,
                              assetId: selectedAssetId,
                          },
                          amount: baseUnitAmount,
                          scope,
                      }
                    : undefined,
            [destination, baseUnitAmount, selectedAssetId, scope],
        )
        const { data: recipientWarning, isPending: isRecipientInfoPending } =
            useRecipientWarningQuery(recipientInput)
        const recipientSafety = useRecipientSafety({
            recipient: destination,
            senderAddress: selectedAddress,
            scope,
        })

        const networkName = chainDisplayNameOf(scope.chainId) ?? scope.chainId

        // A node refuses a send its native balance can't cover at the selected
        // preset's worst-case fee, so check that before signing.
        const feeShortfall = useMemo(() => {
            if (
                !isFeeCoverageChecked ||
                !maxFeeAmount ||
                !nativeSpendable ||
                !baseUnitAmount ||
                !selectedAssetId
            ) {
                return undefined
            }
            const isNativeSend = isNativeAssetId(selectedAssetId)
            const nativeNeeded = isNativeSend
                ? baseUnitAmount.plus(maxFeeAmount)
                : maxFeeAmount
            // A MAX that re-sizes to nothing leaves the whole balance for the fee, which
            // `max < amount + fee` doesn't catch: sending zero would only burn the fee.
            const isEmptyMax = isMaxNativeSend && baseUnitAmount.isZero()
            if (!isEmptyMax && !nativeSpendable.max.lt(nativeNeeded)) {
                return undefined
            }
            const unitName = nativeAsset.unitName ?? ''
            const maxFee = toWholeUnits(maxFeeAmount, nativeAsset)
            const { precision, minPrecision } = resolvePrecision(
                'significant',
                nativeAsset.decimals,
                maxFee,
            )
            const maxFeeLabel = `${formatCurrency(
                maxFee,
                precision,
                unitName,
                currentLanguage,
                false,
                minPrecision,
            )} ${unitName}`
            const params = {
                fee: maxFeeLabel,
                network: networkName,
                symbol: unitName,
            }
            // A slower fee is only worth suggesting when the sender can pick one.
            const chooserBody = isNativeSend
                ? t('send_funds.confirmation.fee_shortfall.body', {
                      fee: maxFeeLabel,
                  })
                : t(
                      'send_funds.confirmation.fee_shortfall.body_non_native',
                      params,
                  )
            return {
                title: t('send_funds.confirmation.fee_shortfall.title', {
                    symbol: unitName,
                }),
                body: canChooseFeePreset
                    ? chooserBody
                    : t(
                          'send_funds.confirmation.fee_shortfall.body_fixed_fee',
                          params,
                      ),
            }
        }, [
            isFeeCoverageChecked,
            maxFeeAmount,
            canChooseFeePreset,
            nativeSpendable,
            baseUnitAmount,
            isMaxNativeSend,
            selectedAssetId,
            isNativeAssetId,
            nativeAsset,
            networkName,
            t,
            currentLanguage,
        ])

        const isFeeCoveragePending =
            !maxFeeAmount ||
            (isFeeCoverageChecked && (!nativeSpendable || !baseUnitAmount))

        const { hasInternet } = useNetworkStatus()
        // Offline the fee read pauses without an error; with no fee held it
        // counts as failed so the reason and a retry show.
        const isFeeFailed = isFeeError || (!hasInternet && !maxFeeAmount)
        const feeError = useMemo((): Optional<FeeErrorNotice> => {
            if (isFeeFailed) {
                return {
                    ...feeErrorCopy(feeEstimateError, t),
                    isRetrying: isFeeRetrying,
                }
            }
            if (!isSpendableError) return undefined
            return {
                title: t('send_funds.input.unreadable_title'),
                body: t('send_funds.input.unreadable_body'),
                canRetry: true,
                isRetrying: false,
            }
        }, [isFeeFailed, feeEstimateError, isFeeRetrying, isSpendableError, t])
        const retryFee = useCallback(() => {
            if (isFeeFailed) refreshFee()
            if (isSpendableError) refreshSpendable()
        }, [isFeeFailed, refreshFee, isSpendableError, refreshSpendable])

        const sendTotal = useSendTotal({
            scope,
            asset,
            amount: reviewedAmount,
            feeAmount,
        })

        const [isSigning, setIsSigning] = useState(false)
        const wasBlurredRef = useRef(false)
        // Regaining focus after failed signing resets slide-to-confirm and re-prices: a build
        // refused for a fee above the one confirmed must not return to the quote it was refused at.
        useEffect(() => {
            if (!isFocused) {
                wasBlurredRef.current = true
                return
            }
            setIsSigning(false)
            if (wasBlurredRef.current) {
                wasBlurredRef.current = false
                refreshFee()
            }
        }, [isFocused, refreshFee])

        const handleConfirm = async () => {
            if (isRecipientInfoPending || recipientSafety.isConfirmBlocked) {
                return
            }

            if (
                !selectedAddress ||
                !selectedAssetId ||
                !destination ||
                !reviewedAmount ||
                !baseUnitAmount
            ) {
                errorToast(
                    t('errors.transaction.title'),
                    t('errors.transaction.body'),
                    {
                        notifier: bottomSheetNotifier.current ?? undefined,
                    },
                )
                return
            }

            if (isFeeCoveragePending || feeShortfall) return

            if (recipientWarning) {
                errorToast(
                    t(
                        recipientWarning.title.key,
                        recipientWarning.title.params,
                    ),
                    recipientWarning.body
                        .map(paragraph => t(paragraph.key, paragraph.params))
                        .join(' '),
                    {
                        notifier: bottomSheetNotifier.current ?? undefined,
                    },
                )
                return
            }

            setIsSigning(true)
            const isConfirmed = await confirmRepeatSend({
                sender: selectedAddress,
                receiver: destination,
                assetId: selectedAssetId,
                baseUnits: baseUnitAmount.toFixed(),
            })
            if (!isConfirmed || !navigation.isFocused()) {
                setIsSigning(false)
                return
            }

            if (isMaxNativeSend) setAmount(reviewedAmount)
            setConfirmedMaxFee(maxFeeAmount)
            navigation.navigate('TransactionProcessing')
        }

        const isReady = !!(
            selectedAccount &&
            selectedAssetId &&
            reviewedAmount &&
            asset
        )

        const isCollectibleAsset = asset ? isCollectible(asset) : false

        const assetLabel = asset?.unitName || asset?.name
        const title = assetLabel
            ? t('send_funds.confirmation.send_on_network', {
                  asset: assetLabel,
                  network: networkName,
              })
            : undefined

        return {
            asset,
            amount: reviewedAmount,
            destination,
            selectedAccount,
            selectedAssetId,
            scope,
            title,
            feePresets,
            selectedFeePreset,
            canChooseFeePreset,
            isFeePending,
            setFeePresetId,
            isQuantumFee,
            currentBalance,
            currentBalancePending,
            note,
            TrailingSection: sendConfirmation?.TrailingSection,
            openNote,
            openRecipientAddress,
            handleConfirm,
            isCollectible: isCollectibleAsset,
            isReady,
            isCloseAccount,
            recipientWarning,
            isRecipientInfoPending,
            recipientSafety,
            isSigning,
            total: sendTotal,
            feeShortfall,
            isFeeCoveragePending,
            feeError,
            retryFee,
        }
    }
