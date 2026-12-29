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
    settleLegacyCardSession,
    useCardSessionStore,
    useCardStore,
    type LegacyCardSessionEvidence,
} from '@perawallet/wallet-core-card'
import { useNetworkStore } from '@perawallet/wallet-core-chain-shared'
import {
    deviceIdForDeployment,
    useDeviceStore,
} from '@perawallet/wallet-core-device'
import { isPersistedStoreIntact } from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    waitForStoreHydration,
    type HydratableStore,
} from './waitForStoreHydration'

const HYDRATION_TIMEOUT_MS = 2000

type PersistedStore = HydratableStore & {
    persist: { getOptions: () => { name?: string } }
}

// `hasHydrated()` is also true for a store that fell back to its defaults.
const isRestored = (store: PersistedStore): boolean => {
    const { name } = store.persist.getOptions()
    return (
        store.persist.hasHydrated() &&
        name !== undefined &&
        isPersistedStoreIntact(getProvider().keyValueStorage, name)
    )
}

const collectEvidence = (): LegacyCardSessionEvidence => {
    const devices = useDeviceStore.getState()
    return {
        hasUsedMainnet: deviceIdForDeployment(devices, 'live') !== null,
        hasUsedTestNetwork:
            deviceIdForDeployment(devices, 'developer') !== null ||
            useNetworkStore.getState().mode !== 'live',
    }
}

/** Says which network an older card session belongs to. Never rejects. */
export const settleCardSession = async (): Promise<void> => {
    const stores: PersistedStore[] = [
        useCardStore,
        useCardSessionStore,
        useDeviceStore,
        useNetworkStore,
    ]
    await Promise.all(
        stores.map(store => waitForStoreHydration(store, HYDRATION_TIMEOUT_MS)),
    )
    // Store defaults would read as a wallet that never left mainnet.
    const isTrusted = stores.every(isRestored)
    await settleLegacyCardSession(isTrusted ? collectEvidence() : null)
}
