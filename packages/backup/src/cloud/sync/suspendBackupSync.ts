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

import { logger, toError } from '@perawallet/wallet-core-shared'
import { stopRestores } from '../restore/restoreRuns'
import { getBackupSyncManager } from './backupSyncManager'

const warn = (message: string, error: unknown): void => {
    logger.warn(message, {
        error: toError(error).message,
    })
}

/** Resolves once no sync or restore is under way. Never rejects: a sync that
 *  cannot be stopped must not keep the user from turning the backup off. */
export const suspendBackupSync = async (): Promise<() => void> => {
    const restoresStopped = stopRestores()
    try {
        const resume = await getBackupSyncManager().suspend()
        await restoresStopped
        return () => {
            resume().catch(error =>
                warn('suspendBackupSync: failed to resume sync', error),
            )
        }
    } catch (error) {
        warn('suspendBackupSync: failed to stop sync manager', error)
        await restoresStopped
        return () => {}
    }
}
