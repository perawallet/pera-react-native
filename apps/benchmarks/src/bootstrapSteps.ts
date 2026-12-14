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

import { seedNativeAssets } from '@perawallet/wallet-core-assets'
import {
    backfillAccountRecords,
    hydrateAccountChainStates,
} from '@perawallet/wallet-core-accounts'
import { derivePQKeygenSeed } from '@perawallet/wallet-core-chain-algorand/blockchain'
import {
    getDatabase,
    initializeDatabase,
} from '@perawallet/wallet-core-database'
import {
    getProvider,
    runKeystoreMaintenance,
    type KeystoreMaintenanceResult,
} from '@perawallet/wallet-extension-provider'

/**
 * The part of the shipped app's startup the scenarios depend on, in the order
 * apps/mobile/src/useAppBootstrap.ts runs it: keystore and database together,
 * then the account records and chain state that need both. It leaves out
 * everything that reaches Firebase, push or the passkey provider.
 */
export const runBenchBootstrap =
    async (): Promise<KeystoreMaintenanceResult> => {
        const provider = getProvider()
        const [maintenance] = await Promise.all([
            runKeystoreMaintenance({ deriveKeygenSeed: derivePQKeygenSeed }),
            initializeDatabase(provider.database).then(() =>
                seedNativeAssets(getDatabase()),
            ),
        ])
        backfillAccountRecords()
        await hydrateAccountChainStates()
        return maintenance
    }
