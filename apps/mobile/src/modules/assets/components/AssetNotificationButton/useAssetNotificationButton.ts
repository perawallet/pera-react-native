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

import { useToggleAssetPriceAlertMutation } from '@perawallet/wallet-core-assets'
import { useAssetToggle } from '../../hooks/useAssetToggle'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'
import type { Optional } from '@perawallet/wallet-core-shared'

export const useAssetNotificationButton = (
    assetId: string,
    isNotificationsEnabled: Optional<boolean>,
    scope: ChainScope,
) => {
    const { toggleAssetPriceAlert, isLoading, isUnavailableOnNetwork } =
        useToggleAssetPriceAlertMutation({ scope })
    const { handleToggle: handleToggleNotifications, ...toggleState } =
        useAssetToggle({
            assetId,
            scope,
            capability: 'priceAlerts',
            isOn: isNotificationsEnabled,
            toggle: toggleAssetPriceAlert,
            isLoading,
            isMutationUnavailable: isUnavailableOnNetwork,
        })

    return { handleToggleNotifications, ...toggleState }
}
