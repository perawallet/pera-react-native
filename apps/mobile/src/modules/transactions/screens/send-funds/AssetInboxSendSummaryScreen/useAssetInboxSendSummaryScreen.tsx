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
    type FC,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react'
import { Decimal } from 'decimal.js'
import { useFocusEffect, useNavigation } from '@react-navigation/native'
import type { StackNavigationProp } from '@react-navigation/stack'
import {
    useAssetInboxSendSummaryQuery,
    useSpendableBalanceQuery,
    type AssetInboxSendSummary,
} from '@perawallet/wallet-core-transactions'
import {
    chainAccountOf,
    useSelectedAccount,
} from '@perawallet/wallet-core-accounts'
import {
    formatAssetAmount,
    useNativeAsset,
    type PeraAsset,
    toWholeUnits,
    useSingleAssetDetailsQuery,
} from '@perawallet/wallet-core-assets'
import {
    displayUnitsToBaseUnitsBigInt,
    generateOrderedUniqueId,
    isIntegrityRequiredError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { config } from '@perawallet/wallet-core-config'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { useBottomSheet } from '@modules/bottom-sheet'
import { useNetworkStatus, useNetworkStatusStore } from '@modules/network'
import { useWebView } from '@modules/webview'
import {
    useRecipientSafety,
    useSendFunds,
    useSendScope,
    type UseRecipientSafetyResult,
} from '@modules/transactions/hooks'
import { AssetInboxWarningContent } from '@modules/transactions/components/send-funds/AssetInboxWarningContent'
import type { SendFundsStackParamList } from '@modules/transactions/routes/send-funds/types'
import { useRepeatSendGate } from '../useRepeatSendGate'
import LightHeaderImage from '@assets/images/asset-inbox-send-light.svg'
import DarkHeaderImage from '@assets/images/asset-inbox-send-dark.svg'
import { useThemeMode } from '@rneui/themed'
import type { SvgProps } from 'react-native-svg'

type UseAssetInboxSendSummaryScreenResult = {
    summary?: AssetInboxSendSummary
    isLoading: boolean
    isUnavailableOnNetwork: boolean
    isIntegrityBlocked: boolean
    /** No summary, because the request failed or its token could not be read. */
    isError: boolean
    /** No summary, because there is no connection. */
    isOffline: boolean
    isRetrying: boolean
    handleRetry: () => void
    assetId: string
    recipientAddress: string
    scope: ChainScope
    recipientSafety: UseRecipientSafetyResult
    amount: Nullable<Decimal>
    /** Display units of the native asset. */
    fee: Nullable<Decimal>
    nativeAsset: PeraAsset
    asset: Nullable<PeraAsset>
    HeaderImageComponent: FC<SvgProps>
    handleSend: () => Promise<void>
    handleReadMore: () => void
    isProcessing: boolean
}

export const useAssetInboxSendSummaryScreen =
    (): UseAssetInboxSendSummaryScreenResult => {
        const scope = useSendScope()
        const nativeAsset = useNativeAsset(scope)
        const navigation =
            useNavigation<StackNavigationProp<SendFundsStackParamList>>()
        const { selectedAssetId, destination, amount, setAssetInboxQuote } =
            useSendFunds()
        const selectedAccount = useSelectedAccount()
        const { request: requestBottomSheet } = useBottomSheet()
        const { confirmRepeatSend } = useRepeatSendGate()
        const { pushWebView } = useWebView()
        const { mode } = useThemeMode()

        const assetId = selectedAssetId ?? ''
        const receiverAddress = destination ?? ''
        const senderAddress = selectedAccount
            ? chainAccountOf(selectedAccount, scope.chainId)?.address
            : undefined
        const recipientSafety = useRecipientSafety({
            recipient: destination,
            senderAddress,
            scope,
        })

        const {
            data: asset,
            isLoading: assetLoading,
            isError: isAssetError,
            isFetching: isAssetFetching,
            refetch: refetchAsset,
        } = useSingleAssetDetailsQuery(assetId, scope)
        const amountBaseUnits =
            amount && asset
                ? displayUnitsToBaseUnitsBigInt(amount, asset.decimals)
                : undefined
        const {
            data: summaryData,
            isLoading: summaryLoading,
            isError: isSummaryError,
            error: summaryError,
            isPaused: isSummaryPaused,
            isFetching: isSummaryFetching,
            isUnavailableOnNetwork,
            refresh,
        } = useAssetInboxSendSummaryQuery(
            scope,
            senderAddress ?? '',
            receiverAddress,
            assetId,
            amountBaseUnits,
        )
        const isIntegrityBlocked =
            isSummaryError && isIntegrityRequiredError(summaryError)
        // Query data is Maybe<T> (null while unavailable); this screen only
        // distinguishes "have a summary" from "don't", so collapse to undefined.
        const summary = summaryData ?? undefined

        const { hasInternet } = useNetworkStatus()
        // A quote already in hand outranks a failed or paused refresh. The
        // summary waits for the asset's decimals, so a failed asset read
        // leaves it missing too.
        const hasFailed = !summary && (isSummaryError || isAssetError)
        const isOffline =
            (!summary && isSummaryPaused) || (hasFailed && !hasInternet)

        const handleRetry = useCallback(() => {
            // A request made offline only fails again.
            if (!useNetworkStatusStore.getState().hasInternet) return
            if (isAssetError) void refetchAsset()
            refresh()
        }, [isAssetError, refetchAsset, refresh])

        // No fee: the inbox quote's network fee is added to the funding below.
        const spendableInput = useMemo(
            () =>
                selectedAccount
                    ? {
                          account: selectedAccount,
                          asset: {
                              chainId: scope.chainId,
                              assetId: nativeAsset.assetId,
                          },
                          scope,
                          fee: new Decimal(0),
                      }
                    : undefined,
            [selectedAccount, scope, nativeAsset.assetId],
        )
        const { data: spendable } = useSpendableBalanceQuery(spendableInput)

        const isLoading = summaryLoading || assetLoading
        const headerImage = mode === 'dark' ? DarkHeaderImage : LightHeaderImage

        useEffect(() => {
            if (!summary || !spendable) return

            // Gate on what the group actually pays, not any other fee the
            // backend quotes.
            const required = new Decimal(
                (summary.fundingAmount + summary.networkFee).toString(),
            )

            if (spendable.max.lt(required)) {
                navigation.replace('InsufficientBalance', {
                    requiredBalanceLabel: formatAssetAmount(
                        required,
                        nativeAsset,
                    ),
                })
            }
        }, [summary, spendable, navigation, nativeAsset])

        const fee = summary
            ? toWholeUnits(
                  summary.fundingAmount + summary.networkFee,
                  nativeAsset,
              )
            : null

        const [isProcessing, setIsProcessing] = useState(false)

        // Returning after a failed send lets the user accept a refreshed quote.
        const hasFocused = useRef(false)
        useFocusEffect(
            useCallback(() => {
                setIsProcessing(false)
                if (hasFocused.current) refresh()
                hasFocused.current = true
            }, [refresh]),
        )

        const handleSend = useCallback(async () => {
            if (
                recipientSafety.isConfirmBlocked ||
                !summary ||
                !spendable ||
                !senderAddress ||
                amountBaseUnits === undefined ||
                spendable.max.lt(
                    (summary.fundingAmount + summary.networkFee).toString(),
                )
            ) {
                return
            }

            // Hold the slider in its slid/loading state while the warning sheet
            // is open and through to the processing screen; only return it to
            // idle if the user backs out (dismisses the warning).
            setIsProcessing(true)
            const isRepeatConfirmed = await confirmRepeatSend({
                sender: senderAddress,
                receiver: receiverAddress,
                assetId,
                baseUnits: amountBaseUnits.toString(),
            })
            const result =
                isRepeatConfirmed && navigation.isFocused()
                    ? await requestBottomSheet<'confirm'>({
                          contents: <AssetInboxWarningContent />,
                          options: { size: 'auto', enablePanDownToClose: true },
                      })
                    : undefined
            if (result === 'confirm') {
                setAssetInboxQuote(summary.quote)
                navigation.navigate('TransactionProcessing')
            } else {
                setIsProcessing(false)
            }
        }, [
            recipientSafety.isConfirmBlocked,
            summary,
            spendable,
            senderAddress,
            receiverAddress,
            assetId,
            amountBaseUnits,
            confirmRepeatSend,
            requestBottomSheet,
            setAssetInboxQuote,
            navigation,
        ])

        const handleReadMore = useCallback(() => {
            pushWebView({
                id: generateOrderedUniqueId(),
                url: config.assetInboxSupportUrl,
            })
        }, [pushWebView])

        return {
            summary,
            isLoading,
            isUnavailableOnNetwork,
            isIntegrityBlocked,
            isError: hasFailed,
            isOffline,
            isRetrying: isSummaryFetching || isAssetFetching,
            handleRetry,
            assetId,
            recipientAddress: receiverAddress,
            scope,
            recipientSafety,
            fee,
            nativeAsset,
            amount: amount ?? null,
            HeaderImageComponent: headerImage,
            asset: asset ?? null,
            handleSend,
            handleReadMore,
            isProcessing,
        }
    }
