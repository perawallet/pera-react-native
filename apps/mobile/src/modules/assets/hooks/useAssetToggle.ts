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
import { deploymentOf } from '@perawallet/wallet-core-config'
import { useDeploymentDeviceID } from '@perawallet/wallet-core-device'
import {
    useChainCapability,
    useIsCapabilityRestricted,
} from '@perawallet/wallet-core-chain-shared'
import { useIsAssetTrackable } from '@perawallet/wallet-core-assets'
import {
    PeraServiceUnavailableError,
    type Optional,
} from '@perawallet/wallet-core-shared'
import { useErrorToast } from '@hooks/useErrorToast'
import type {
    ChainCapability,
    ChainScope,
} from '@perawallet/wallet-core-chain-contract'

type UseAssetToggleParams = {
    assetId: string
    scope: ChainScope
    capability: ChainCapability
    /** Undefined while the current state is unknown. */
    isOn: Optional<boolean>
    toggle: (params: {
        assetID: string
        deviceId: string
        enabled: boolean
    }) => void
    isLoading: boolean
    isMutationUnavailable: boolean
}

type UseAssetToggleResult = {
    handleToggle: () => void
    isVisible: boolean
    isDisabled: boolean
    isUnavailableOnNetwork: boolean
}

export const useAssetToggle = ({
    assetId,
    scope,
    capability,
    isOn,
    toggle,
    isLoading,
    isMutationUnavailable,
}: UseAssetToggleParams): UseAssetToggleResult => {
    const deviceId = useDeploymentDeviceID(deploymentOf(scope))
    const { showError } = useErrorToast()
    const hasCapability = useChainCapability(scope.chainId, capability)
    // Off for the chain outright hides the control; off only because of the
    // chain's current network mode keeps it, to explain why.
    const isRestricted = useIsCapabilityRestricted(scope.chainId, capability)
    const isTrackable = useIsAssetTrackable(scope, assetId)
    const isUnavailableOnNetwork = isMutationUnavailable || !hasCapability
    // Where the network has the capability, an asset the backend refuses (a
    // 404) hides the control; one still loading keeps it, disabled.
    const isVisible = isUnavailableOnNetwork
        ? isRestricted
        : isTrackable !== false

    const handleToggle = useCallback(() => {
        // Stays reachable (not truly disabled) so the tap can explain why,
        // instead of the press being silently swallowed.
        if (isUnavailableOnNetwork) {
            showError(new PeraServiceUnavailableError(scope))
            return
        }
        if (deviceId && isOn !== undefined) {
            toggle({
                assetID: assetId,
                deviceId: `${deviceId}`,
                enabled: !isOn,
            })
        }
    }, [
        assetId,
        deviceId,
        isOn,
        toggle,
        scope,
        isUnavailableOnNetwork,
        showError,
    ])

    return {
        handleToggle,
        isVisible,
        isDisabled:
            !deviceId ||
            isOn === undefined ||
            isLoading ||
            isTrackable === undefined,
        isUnavailableOnNetwork,
    }
}
