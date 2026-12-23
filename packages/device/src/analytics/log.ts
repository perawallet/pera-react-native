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

import { getProvider } from '@perawallet/wallet-extension-provider'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import { logger } from '@perawallet/wallet-core-shared'

const TESTNET_PREFIX = 't_'

/**
 * Resolves the raw event/screen name to send, prefixing in every mode but
 * live. The `t_` prefix is shared across every Pera client app, so betanet and
 * custom reuse it rather than introducing per-network prefixes that would
 * fragment existing dashboards.
 */
export const resolveEventName = (name: string): string =>
    useNetworkStore.getState().mode === 'live'
        ? name
        : `${TESTNET_PREFIX}${name}`

/**
 * Sends a name and payload as they are. Kept inside this package: everything
 * the app reports goes through `track`, which lets only listed values out.
 */
export const logEvent = (
    name: string,
    payload?: Record<string, unknown>,
): void => {
    try {
        getProvider().analytics.logEvent(resolveEventName(name), payload)
    } catch (error) {
        logger.warn('[analytics] Failed to track event', { error })
    }
}
