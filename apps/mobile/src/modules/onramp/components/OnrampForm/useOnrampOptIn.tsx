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

import { useCallback } from 'react'
import {
    toScopeKey,
    type ChainScope,
} from '@perawallet/wallet-core-chain-contract'
import {
    useCancelRampOrderMutation,
    type ConfirmReceiveContext,
    type EnsureCanReceive,
    type RampOrder,
} from '@perawallet/wallet-core-onramp'
import {
    AppError,
    ErrorCategory,
    logger,
    ZERO_DECIMAL,
} from '@perawallet/wallet-core-shared'
import { useBottomSheet } from '@modules/bottom-sheet'
import { OptInConfirmationContent } from '@modules/assets'

type UseOnrampOptInResult = {
    /** The standard opt-in sheet, with a 0 fee when a sponsor pays for it. */
    confirmOptIn: (
        accountAddress: string,
        scope: ChainScope,
        context: ConfirmReceiveContext,
    ) => Promise<boolean | bigint>
    /**
     * Runs the opt-in the order still asks for. Resolves false when the user
     * declines; the order is cancelled whenever it can't go ahead.
     */
    completeOrderOptIn: (
        order: RampOrder,
        orderScope: ChainScope,
    ) => Promise<boolean>
}

/** `ensureCanReceive` readies accounts on the order's chain only. */
export const useOnrampOptIn = (
    ensureCanReceive: EnsureCanReceive,
): UseOnrampOptInResult => {
    const { request: requestBottomSheet } = useBottomSheet()
    const { mutateAsync: cancelOrder } = useCancelRampOrderMutation()

    const confirmOptIn = useCallback(
        async (
            accountAddress: string,
            scope: ChainScope,
            { assetId, isSponsored }: ConfirmReceiveContext,
        ): Promise<boolean | bigint> => {
            const result = await requestBottomSheet<bigint>({
                contents: (
                    <OptInConfirmationContent
                        assetId={assetId}
                        accountAddress={accountAddress}
                        scope={scope}
                        fee={isSponsored ? ZERO_DECIMAL : undefined}
                    />
                ),
                options: { size: 'auto', enablePanDownToClose: true },
            })
            return result ?? false
        },
        [requestBottomSheet],
    )

    // The router's node showed no opt-in when it placed the order. The checkout
    // and the deposit address wait for one, since a payout to an account that
    // can't hold the asset fails after the user has paid.
    const completeOrderOptIn = useCallback(
        async (order: RampOrder, orderScope: ChainScope): Promise<boolean> => {
            const { optIn } = order
            if (!optIn) return true
            const abandon = () =>
                cancelOrder({
                    scope: orderScope,
                    orderId: order.orderId,
                }).catch(error => {
                    logger.warn(
                        'Failed to cancel an order whose opt-in did not finish',
                        { error },
                    )
                })
            try {
                if (toScopeKey(optIn.scope) !== toScopeKey(orderScope)) {
                    throw new AppError(
                        'The order asks for an opt-in on another network.',
                        { category: ErrorCategory.UNKNOWN, recoverable: false },
                    )
                }
                for (const assetId of optIn.assetIds) {
                    const isReady = await ensureCanReceive({
                        address: optIn.address,
                        scope: optIn.scope,
                        assetId,
                        confirm: context =>
                            confirmOptIn(optIn.address, optIn.scope, context),
                    })
                    if (!isReady) {
                        void abandon()
                        return false
                    }
                }
                return true
            } catch (error) {
                void abandon()
                throw error
            }
        },
        [cancelOrder, ensureCanReceive, confirmOptIn],
    )

    return { confirmOptIn, completeOrderOptIn }
}
