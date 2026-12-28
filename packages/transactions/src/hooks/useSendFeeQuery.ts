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

import { useMemo } from 'react'
import { Decimal } from 'decimal.js'
import {
    feePresetOf,
    type ChainScope,
    type FeeEstimate,
    type FeePreset,
} from '@perawallet/wallet-core-chain-contract'
import { getChainDescriptor } from '@perawallet/wallet-core-chain-shared'
import { useMinFeeForSender } from '@perawallet/wallet-core-signing'
import type { Nullable, Optional } from '@perawallet/wallet-core-shared'
import { sendFlowChainAdapters } from '../chain-adapter'
import { useTransferFeeEstimateQuery } from './useTransferFeeEstimateQuery'

export type SendFeeQueryInput = {
    scope: ChainScope
    senderAddress: Optional<string>
    assetId: Optional<string>
    /** Unknown before the receiver is picked; the sender stands in to price the call. */
    recipient?: string
    /** Base units of the sent asset; unknown before the amount is entered. */
    amount?: Decimal
    /** Unset or unknown means the chain's default preset. */
    feePresetId?: string
    /** Keep re-pricing while mounted; for the screen whose fee the send is capped at. */
    isLive?: boolean
}

export type UseSendFeeQueryResult = {
    /** Base units of the native asset: the expected cost at `selectedPreset`. */
    feeAmount: Optional<Decimal>
    /** Base units of the native asset: the most the send can be charged, which balances must cover. */
    maxFeeAmount: Optional<Decimal>
    /** Unset until the fee is known. */
    presets: Optional<FeeEstimate['presets']>
    /** The preset the send is built at. */
    selectedPreset: Optional<FeePreset>
    /** The sender can pick between more than one preset. */
    canChoosePreset: boolean
    isPending: boolean
    /** The estimate failed: the fee is unknown, never zero. */
    isError: boolean
    /** Why the estimate failed; set exactly when `isError` is. */
    error: Nullable<Error>
    /** A failed estimate is being re-priced; `isError` holds until it lands. */
    isRetrying: boolean
    /** Re-prices now. */
    refresh: () => void
}

const ZERO = new Decimal(0)

/**
 * The fee a send will be built with. It picks its path with the same check
 * `useTransactionSendFlow` builds with: a chain with a send-flow adapter keeps
 * its PQ-aware minimum fee, and any other chain is priced by its transfer
 * adapter.
 */
export const useSendFeeQuery = ({
    scope,
    senderAddress,
    assetId,
    recipient,
    amount,
    feePresetId,
    isLive,
}: SendFeeQueryInput): UseSendFeeQueryResult => {
    const hasSendFlow = sendFlowChainAdapters.has(scope.chainId)
    const {
        minFee,
        isPending: isMinFeePending,
        error: minFeeError,
        isRetrying: isMinFeeRetrying,
        refresh: refreshMinFee,
    } = useMinFeeForSender(senderAddress, scope.chainId)

    const estimateInput = useMemo(
        () =>
            !hasSendFlow && senderAddress && assetId
                ? {
                      intent: {
                          kind: 'transfer' as const,
                          from: senderAddress,
                          to: recipient ?? senderAddress,
                          assetRef: { chainId: scope.chainId, assetId },
                          amount: amount ?? ZERO,
                      },
                      scope,
                  }
                : undefined,
        [hasSendFlow, senderAddress, assetId, recipient, amount, scope],
    )
    const {
        data: estimate,
        isPending: isEstimatePending,
        isError: isEstimateError,
        error: estimateError,
        isRetrying: isEstimateRetrying,
        refresh,
    } = useTransferFeeEstimateQuery(estimateInput, { isLive })

    const minFeeEstimate = useMemo(
        () =>
            hasSendFlow && minFee !== undefined
                ? sendFlowChainAdapters
                      .get(scope.chainId)
                      .minFeeEstimate(new Decimal(minFee.toString()))
                : undefined,
        [hasSendFlow, minFee, scope.chainId],
    )
    const { canChooseFeePreset } = getChainDescriptor(scope.chainId).protocol

    return useMemo(() => {
        const priced = hasSendFlow ? minFeeEstimate : estimate
        const selectedPreset = priced && feePresetOf(priced, feePresetId)
        const fee = {
            feeAmount: selectedPreset?.amount,
            maxFeeAmount: selectedPreset?.maxAmount ?? selectedPreset?.amount,
            presets: priced?.presets,
            selectedPreset,
            canChoosePreset:
                canChooseFeePreset && (priced?.presets.length ?? 0) > 1,
        }
        if (hasSendFlow) {
            return {
                ...fee,
                isPending: isMinFeePending,
                isError: minFeeError !== null,
                error: minFeeError,
                isRetrying: isMinFeeRetrying,
                refresh: refreshMinFee,
            }
        }
        return {
            ...fee,
            isPending: isEstimatePending,
            isError: isEstimateError,
            error: estimateError,
            isRetrying: isEstimateRetrying,
            refresh,
        }
    }, [
        hasSendFlow,
        minFeeEstimate,
        isMinFeePending,
        minFeeError,
        isMinFeeRetrying,
        refreshMinFee,
        estimate,
        feePresetId,
        canChooseFeePreset,
        isEstimatePending,
        isEstimateError,
        estimateError,
        isEstimateRetrying,
        refresh,
    ])
}
