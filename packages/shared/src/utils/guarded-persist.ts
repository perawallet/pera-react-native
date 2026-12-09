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

import { persistedStoreSnapshots } from '../migration/snapshot'
import { createGuardedPersist } from './guarded-persist-core'
import { logger } from './logging'

export {
    PersistedStateQuarantinedError,
    quarantineKeyFor,
    readQuarantinedStates,
    type GuardedPersistOptions,
    type PersistedStoreSnapshots,
    type QuarantinableStorage,
    type QuarantinedState,
    type QuarantineReason,
} from './guarded-persist-core'

/**
 * See {@link createGuardedPersist}; reports quarantines through the app logger
 * and snapshots the blob before a migration rewrites it.
 */
export const guardedPersist = createGuardedPersist(
    logger,
    persistedStoreSnapshots,
)
