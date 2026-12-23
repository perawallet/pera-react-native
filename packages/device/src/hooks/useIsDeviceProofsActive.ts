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

import type { WalletMode } from '@perawallet/wallet-core-chain-contract'
import {
    RemoteConfigKeys,
    useRemoteConfigBooleanValue,
} from '@perawallet/wallet-core-remote-config'
import { useDeviceStore } from '../store'

/** `isDeviceProofsActive`, for a component that follows it. */
export const useIsDeviceProofsActive = (deployment: WalletMode): boolean => {
    const hasSecret = useDeviceStore(state =>
        state.secretDeployments.includes(deployment),
    )
    const isEnabled = useRemoteConfigBooleanValue(
        RemoteConfigKeys.enable_device_proofs,
        false,
    )
    return hasSecret || isEnabled
}
