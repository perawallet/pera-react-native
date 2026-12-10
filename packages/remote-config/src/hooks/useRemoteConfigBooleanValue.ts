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


import { useCallback, useSyncExternalStore } from 'react'
import { getProvider } from '@perawallet/wallet-extension-provider'
import { readRemoteConfigWithOverrides } from '../utils/readRemoteConfigWithOverrides'
import { useRemoteConfigOverrides } from './useRemoteConfigOverrides'

// Module-level so its identity is stable and useSyncExternalStore does not resubscribe each render.
const subscribeToActivation = (onChange: () => void): (() => void) =>
    getProvider().remoteConfig.addActivationListener(onChange)

/**
 * `useRemoteConfig()` never re-renders when Firebase activates values after
 * mount, so a flag read there stays on its default for the session. This
 * re-renders the caller when an activation or an override changes the answer.
 */
export const useRemoteConfigBooleanValue = (
    key: string,
    fallback: boolean,
): boolean => {
    const { configOverrides } = useRemoteConfigOverrides()
    const getSnapshot = useCallback(
        () =>
            readRemoteConfigWithOverrides(
                getProvider().remoteConfig,
                configOverrides,
            ).getBooleanValue(key, fallback),
        [configOverrides, key, fallback],
    )
    return useSyncExternalStore(subscribeToActivation, getSnapshot)
}
