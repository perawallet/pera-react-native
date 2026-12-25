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
import { toggleAssetPriceAlert } from '../api'
import {
    useToggleAssetFlagMutation,
    type ToggleAssetFlagParams,
    type ToggleAssetFlagResult,
} from './useToggleAssetFlagMutation'

type UseToggleAssetPriceAlertMutationResult = Omit<
    ToggleAssetFlagResult,
    'toggle' | 'toggleAsync'
> & {
    toggleAssetPriceAlert: (params: ToggleAssetFlagParams) => void
    toggleAssetPriceAlertAsync: ToggleAssetFlagResult['toggleAsync']
}

type UseToggleAssetPriceAlertMutationOptions = {
    scope: ChainScope
}

export const useToggleAssetPriceAlertMutation = (
    options: UseToggleAssetPriceAlertMutationOptions,
): UseToggleAssetPriceAlertMutationResult => {
    const { toggle, toggleAsync, ...rest } = useToggleAssetFlagMutation({
        ...options,
        field: 'isPriceAlertEnabled',
        capability: 'priceAlerts',
        request: toggleAssetPriceAlert,
        source: 'useToggleAssetPriceAlertMutation',
        failureMessage: 'Failed to toggle asset price alert',
    })
    return {
        ...rest,
        toggleAssetPriceAlert: toggle,
        toggleAssetPriceAlertAsync: toggleAsync,
    }
}
