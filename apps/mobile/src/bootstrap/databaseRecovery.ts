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
    classifyDatabaseError,
    type InitializeDatabaseOptions,
} from '@perawallet/wallet-core-database'
import { resetSyncCursors } from '@perawallet/wallet-core-background'
import { logger } from '@perawallet/wallet-core-shared'

type DatabaseRecovery = NonNullable<InitializeDatabaseOptions['recovery']>

// Only a failure the migration itself raised is worth clearing the cache for:
// a full disk or a locked file would fail the rerun too, and a corrupt file is
// rebuilt by the runner.
export const databaseRecovery: DatabaseRecovery = {
    isRecoverable: error => classifyDatabaseError(error) === 'rejected',
    onReset: tag => {
        logger.warn('[Database] cache rebuilt', { tag })
        // The cursors still describe the wiped rows: transaction sync only asks
        // for rounds past the stale cursor, and assets and prices would wait out
        // their TTLs.
        resetSyncCursors()
    },
}
