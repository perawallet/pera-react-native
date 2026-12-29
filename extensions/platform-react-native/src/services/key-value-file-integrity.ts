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

import { requireOptionalNativeModule } from 'expo'
import {
    logger,
    migrationId,
    type Nullable,
    registerStore,
    reportMigrationOutcome,
} from '@perawallet/wallet-core-shared'

const LOG_SOURCE = 'KeyValueFileIntegrity'

/** MMKV's own default id, so the data an existing install holds still opens. */
export const DEFAULT_MMKV_ID = 'mmkv.default'

/**
 * `preserved`: the file was damaged and a copy is on disk. `unpreserved`: it
 * was, and the copy failed. `unchecked`: nothing could say.
 */
export type KeyValueFileIntegrity =
    | 'intact'
    | 'absent'
    | 'preserved'
    | 'unpreserved'
    | 'unchecked'

interface NativePeraKeyValueIntegrity {
    preserveIfDamaged(id: string, isRemembered: boolean): { status: string }
    forgetDamage(id: string): void
    discardPreserved(id: string): void
}

const loadNativeModule = (): Nullable<NativePeraKeyValueIntegrity> =>
    requireOptionalNativeModule<NativePeraKeyValueIntegrity>(
        'PeraKeyValueIntegrity',
    )

/**
 * Copies the file aside when MMKV's own validity check would reject it. Must
 * run before MMKV opens the file: recovery rewrites it in place. With
 * `isRemembered` a damaged file stays `preserved` at later launches, until
 * {@link forgetKeyValueFileDamage}.
 */
export const checkKeyValueFile = (
    id: string,
    isRemembered: boolean,
): KeyValueFileIntegrity => {
    const native = loadNativeModule()
    if (!native) {
        logger.warn('PeraKeyValueIntegrity native module is missing', {
            source: LOG_SOURCE,
        })
        return 'unchecked'
    }
    let status: unknown
    try {
        status = native.preserveIfDamaged(id, isRemembered).status
    } catch {
        // No error object: its message could quote a path.
        logger.warn('PeraKeyValueIntegrity could not preserve the file', {
            source: LOG_SOURCE,
        })
        return 'unpreserved'
    }
    if (status === 'intact' || status === 'absent' || status === 'preserved') {
        return status
    }
    logger.warn('PeraKeyValueIntegrity returned an unknown status', {
        source: LOG_SOURCE,
    })
    return 'unchecked'
}

export const reportKeyValueFileIntegrity = (
    id: string,
    integrity: KeyValueFileIntegrity,
): void => {
    // oxlint-disable-next-line pera/migration-runners-report -- maintenance pass with nothing to do: the file is intact, absent or unchecked
    if (integrity !== 'preserved' && integrity !== 'unpreserved') return
    reportMigrationOutcome({
        mechanism: 'persisted-store',
        migrationId: migrationId(`key-value-file/${id}`),
        operation: 'run',
        ...(integrity === 'preserved'
            ? ({ outcome: 'deferred', reason: 'corrupt' } as const)
            : ({ outcome: 'failed', reason: 'write-failed' } as const)),
    })
}

/** Never throws: a note that stays only repeats the check at the next launch. */
export const forgetKeyValueFileDamage = (id: string): void => {
    try {
        loadNativeModule()?.forgetDamage(id)
    } catch {
        logger.warn('PeraKeyValueIntegrity could not forget the damage', {
            source: LOG_SOURCE,
        })
    }
}

export const discardPreservedKeyValueFiles = (id: string): void => {
    try {
        loadNativeModule()?.discardPreserved(id)
    } catch {
        logger.warn('PeraKeyValueIntegrity could not discard its copies', {
            source: LOG_SOURCE,
        })
    }
}

// The copies hold the store's contents in plaintext, so Reset All Data removes them.
registerStore({
    name: 'key-value-file-preserved',
    clearStorage: () => discardPreservedKeyValueFiles(DEFAULT_MMKV_ID),
    resetState: () => {},
})
