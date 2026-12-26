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
    readRemoteConfigWithOverrides,
    RemoteConfigKeys,
    useRemoteConfigStore,
} from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { isDeviceSecretKnown } from './deviceSecret'

/**
 * The flag only decides whether a new secret may be made. A deployment that has
 * had one keeps using it, or the backend would refuse this device. So does one
 * whose secret a wipe left behind: only the proof sync replaces it.
 */
export const isDeviceProofsActive = (deployment: WalletMode): boolean =>
    isDeviceSecretKnown(deployment) ||
    readRemoteConfigWithOverrides(
        getProvider().remoteConfig,
        useRemoteConfigStore.getState().configOverrides,
    ).getBooleanValue(RemoteConfigKeys.enable_device_proofs, false)
