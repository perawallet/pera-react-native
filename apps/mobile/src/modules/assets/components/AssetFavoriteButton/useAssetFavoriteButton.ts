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

import { useAccountHoldingsInvalidator } from '@perawallet/wallet-core-accounts'
import { useToggleAssetFavoriteMutation } from '@perawallet/wallet-core-assets'
import { useAssetToggle } from '../../hooks/useAssetToggle'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'

export const useAssetFavoriteButton = (
    assetId: string,
    isFavorite: Optional<boolean>,
    scope: ChainScope,
) => {
    const { invalidate: invalidateHoldings } = useAccountHoldingsInvalidator()
    const { toggleAssetFavorite, isLoading, isUnavailableOnNetwork } =
        useToggleAssetFavoriteMutation({
            scope,
            onLocalWrite: invalidateHoldings,
        })
    const { handleToggle: handleToggleFavorite, ...toggleState } =
        useAssetToggle({
            assetId,
            scope,
            capability: 'assetFavorites',
            isOn: isFavorite,
            toggle: toggleAssetFavorite,
            isLoading,
            isMutationUnavailable: isUnavailableOnNetwork,
        })

    return { handleToggleFavorite, ...toggleState }
}
