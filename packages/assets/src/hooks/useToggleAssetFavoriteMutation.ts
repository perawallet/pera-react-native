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

import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import { toggleAssetFavorite } from '../api'
import {
    useToggleAssetFlagMutation,
    type ToggleAssetFlagParams,
    type ToggleAssetFlagResult,
} from './useToggleAssetFlagMutation'

type UseToggleAssetFavoriteMutationResult = Omit<
    ToggleAssetFlagResult,
    'toggle'
> & { toggleAssetFavorite: (params: ToggleAssetFlagParams) => void }

type UseToggleAssetFavoriteMutationOptions = {
    scope: ChainScope
    /**
     * Fired after the local metadata write, on both the optimistic path and the
     * rollback. Lets a caller refresh queries this package can't reach — the
     * account holdings list sorts favorites first, and invalidating it from the
     * call site would race this write.
     */
    onLocalWrite?: () => void
}

export const useToggleAssetFavoriteMutation = (
    options: UseToggleAssetFavoriteMutationOptions,
): UseToggleAssetFavoriteMutationResult => {
    const { toggle, ...rest } = useToggleAssetFlagMutation({
        ...options,
        field: 'isFavorited',
        capability: 'assetFavorites',
        request: toggleAssetFavorite,
        source: 'useToggleAssetFavoriteMutation',
        failureMessage: 'Failed to toggle asset favorite',
    })
    return { ...rest, toggleAssetFavorite: toggle }
}
