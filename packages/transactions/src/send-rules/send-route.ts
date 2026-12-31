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

import type { Optional } from '@perawallet/wallet-core-shared'

/** How a send reaches its receiver. */
export type SendRoute = 'normal' | 'express' | 'sendAssetInbox'

export type ReceiverHoldingInput = {
    /** True when the chain has a send-flow adapter; without one any account can receive any asset. */
    hasSendFlow: boolean
    assetId: Optional<string>
    isNativeAsset: boolean
}

/** True when the receiver has to hold the asset already for a plain transfer. */
export const needsReceiverHolding = ({
    hasSendFlow,
    assetId,
    isNativeAsset,
}: ReceiverHoldingInput): boolean => hasSendFlow && !!assetId && !isNativeAsset

export type StoredHoldingsRouteInput = ReceiverHoldingInput & {
    receiverHoldings: Optional<readonly { assetId: string }[]>
}

export const routeFromStoredHoldings = (
    input: StoredHoldingsRouteInput,
): 'normal' | 'needs-chain-read' => {
    if (!needsReceiverHolding(input)) return 'normal'

    // Stored holdings also read empty for an account that has not synced, so
    // they can only prove the receiver holds the asset.
    const isHeld = input.receiverHoldings?.some(
        holding => holding.assetId === input.assetId,
    )
    return isHeld ? 'normal' : 'needs-chain-read'
}

export type ChainHoldingsRouteInput = {
    assetId: string
    receiverHoldings: readonly { assetId: string }[]
    /** The receiver is a wallet account the user can sign for. */
    isReceiverSignable: boolean
    canUseAssetInbox: boolean
    /** The network has a Pera deployment, which the inbox's backend needs. */
    isPeraBacked: boolean
}

export const routeFromChainHoldings = ({
    assetId,
    receiverHoldings,
    isReceiverSignable,
    canUseAssetInbox,
    isPeraBacked,
}: ChainHoldingsRouteInput): SendRoute | 'inbox-unavailable' => {
    if (receiverHoldings.some(holding => holding.assetId === assetId)) {
        return 'normal'
    }
    // The wallet signs for the receiver too, so it can add the asset and send.
    if (isReceiverSignable) return 'express'

    return canUseAssetInbox && isPeraBacked
        ? 'sendAssetInbox'
        : 'inbox-unavailable'
}
