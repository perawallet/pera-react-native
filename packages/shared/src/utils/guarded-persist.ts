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

import { reportPersistedStoreRun } from '../migration/persisted-store-run'
import { persistedStoreSnapshots } from '../migration/snapshot'
import { createGuardedPersist } from './guarded-persist-core'
import { logger } from './logging'

export {
    isPersistedStoreIntact,
    PersistedStateQuarantinedError,
    quarantineKeyFor,
    readQuarantine,
    readQuarantinedStates,
    type GuardedPersistOptions,
    type PersistedStoreRunReporter,
    type PersistedStoreSnapshots,
    type QuarantinableStorage,
    type QuarantinedState,
    type QuarantineReason,
    type WritesBlockedReason,
} from './guarded-persist-core'

/**
 * See {@link createGuardedPersist}; reports quarantines through the app logger,
 * snapshots the blob before a migration rewrites it, and reports each
 * migration's outcome.
 */
export const guardedPersist = createGuardedPersist(
    logger,
    persistedStoreSnapshots,
    reportPersistedStoreRun,
)
