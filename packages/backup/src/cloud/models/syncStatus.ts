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

import type { Nullable } from '@perawallet/wallet-core-shared'
import type { BackupSyncResult } from './syncState'

export type BackupSyncStatus =
    | 'idle'
    | 'pending'
    | 'syncing'
    | 'upToDate'
    | 'error'

type DeriveParams = {
    isConfigured: boolean
    isSyncing: boolean
    lastSyncResult: Nullable<BackupSyncResult>
}

export const deriveBackupSyncStatus = ({
    isConfigured,
    isSyncing,
    lastSyncResult,
}: DeriveParams): BackupSyncStatus => {
    if (!isConfigured) return 'idle'
    if (isSyncing) return 'syncing'
    if (lastSyncResult === 'FAILED' || lastSyncResult === 'INCOMPLETE')
        return 'error'
    if (lastSyncResult === null) return 'pending'
    return 'upToDate'
}
