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
    chainAccountOf,
    sendsThroughCustodian,
    useCanSignWith,
    type WalletAccount,
} from '@perawallet/wallet-core-accounts'
import {
    PeraAssetVerificationTier,
    type DisplayableAsset,
} from '@perawallet/wallet-core-assets'
import type { ChainId } from '@perawallet/wallet-core-chain-contract'
import { useChainCapability } from '@perawallet/wallet-core-chain-shared'
import { useCanBuyAsset } from '@perawallet/wallet-core-onramp'
import type { Maybe } from '@perawallet/wallet-core-shared'
import { useSwapScope } from '@perawallet/wallet-core-swaps'
import { unvettedTierOf } from '@modules/assets/utils/verification'

export type UseAssetActionButtonsResult = {
    /** Nothing held signs for the account here and no custodian sends for it: a watch account's buttons. */
    isReadOnly: boolean
    canSwap: boolean
    canBuy: boolean
    canSend: boolean
    canReceive: boolean
}

export const useAssetActionButtons = (
    account: Maybe<WalletAccount>,
    chainId: ChainId,
    asset?: DisplayableAsset,
): UseAssetActionButtonsResult => {
    const canSign = useCanSignWith(account ?? null, chainId)
    const isCustodied = !!account && sendsThroughCustodian(account, chainId)
    const canSwapOnChain = useSwapScope(account ?? null, chainId) !== null
    const canBuy = useCanBuyAsset({
        account: account ?? null,
        chainId,
        assetId: asset?.assetId,
    })
    // A send runs on the asset's chain, whichever of the account's chains that is.
    const canSendOnChain = useChainCapability(chainId, 'send')
    const canReceiveOnChain = useChainCapability(chainId, 'receive')
    const isOnChain = !account || chainAccountOf(account, chainId) !== undefined
    // A swap sends the user to approve a contract; for a token Pera flagged,
    // that is the lure to avoid.
    const isSuspicious =
        asset !== undefined &&
        unvettedTierOf(asset, chainId) === PeraAssetVerificationTier.suspicious
    return {
        isReadOnly: !canSign && !isCustodied,
        // A custodian takes transfers only, so a swap still needs a signer here.
        canSwap: canSwapOnChain && canSign && !isSuspicious,
        canBuy,
        canSend: canSendOnChain && isOnChain,
        canReceive: canReceiveOnChain && isOnChain,
    }
}
