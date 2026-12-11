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
    readRemoteConfigWithOverrides,
    RemoteConfigKeys,
    useRemoteConfigStore,
} from '@perawallet/wallet-core-remote-config'
import { getProvider } from '@perawallet/wallet-extension-provider'

// The fallback is false so a config that has not been fetched yet reads as
// off: the wipe cannot be undone, so it must never run on a missing value.
export const isLegacyWipeAllowed = (): boolean =>
    readRemoteConfigWithOverrides(
        getProvider().remoteConfig,
        useRemoteConfigStore.getState().configOverrides,
    ).getBooleanValue(RemoteConfigKeys.pera_7_legacy_wipe, false)
