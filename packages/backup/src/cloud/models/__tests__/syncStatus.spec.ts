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

import { describe, test, expect } from 'vitest'
import type { Nullable } from '@perawallet/wallet-core-shared'
import type { BackupSyncResult } from '../syncState'
import { deriveBackupSyncStatus } from '../syncStatus'

const base = {
    isConfigured: true,
    isSyncing: false,
    lastSyncResult: null as Nullable<BackupSyncResult>,
}

describe('deriveBackupSyncStatus', () => {
    test('idle when not configured', () => {
        expect(deriveBackupSyncStatus({ ...base, isConfigured: false })).toBe(
            'idle',
        )
    })
    test('syncing takes precedence over the last result', () => {
        expect(
            deriveBackupSyncStatus({
                ...base,
                isSyncing: true,
                lastSyncResult: 'FAILED',
            }),
        ).toBe('syncing')
    })
    test.each(['FAILED', 'INCOMPLETE'] as const)(
        'error when last result is %s',
        lastSyncResult => {
            expect(deriveBackupSyncStatus({ ...base, lastSyncResult })).toBe(
                'error',
            )
        },
    )
    test('not upToDate before the first sync has ever completed', () => {
        expect(deriveBackupSyncStatus({ ...base, lastSyncResult: null })).toBe(
            'pending',
        )
    })
    test('upToDate when configured, clean, last result success', () => {
        expect(
            deriveBackupSyncStatus({ ...base, lastSyncResult: 'SUCCESS' }),
        ).toBe('upToDate')
    })
})
