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
    RemoteConfigKeys,
    type RemoteConfigStore,
} from '@perawallet/wallet-core-remote-config'
import { useMigrationGateStore } from '@perawallet/wallet-core-migrate'
import { getProvider } from '@perawallet/wallet-extension-provider'

export type Pera6FixtureResult = 'applied' | 'unavailable'

export type SetConfigOverride = RemoteConfigStore['setConfigOverride']

/**
 * Plants the migration simulator's Pera 6 data with the defaults of the Settings simulator
 * screen, and turns the import's flag on (it is off by default, and Remove All clears overrides).
 * The data is written natively; no key material passes through JS.
 */
export const plantPera6Data = async (
    setConfigOverride: SetConfigOverride,
): Promise<Pera6FixtureResult> => {
    const { migration } = getProvider()
    const devTools = migration.devTools
    if (!devTools) return 'unavailable'
    const plans = await migration.getMigrationPlans()
    if (plans.length === 0) return 'unavailable'

    // Otherwise the flag turning on makes the mounted gate start the import in this session.
    useMigrationGateStore.getState().setStatus({ needsMigration: false })
    setConfigOverride(RemoteConfigKeys.pera_7_migration, true)
    for (const plan of plans) {
        await devTools.simulateLegacyDatabase({
            dbName: plan.dbName,
            version: plan.oldestSupported,
            includeUnroutableAccounts: false,
            includeAuthState: false,
            storeInAppSandbox: false,
            keyFault: 'none',
            includeEmptyStoreBeside: false,
            keystoreFault: 'none',
            corruptAccountsDatabase: false,
        })
    }
    return 'applied'
}

export const resetPera6Data = async (
    setConfigOverride: SetConfigOverride,
): Promise<void> => {
    setConfigOverride(RemoteConfigKeys.pera_7_migration, null)
    await getProvider().migration.resetLegacyData()
}
