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
    discardPreservedStorageFiles,
    forgetStorageFileDamage,
    nameInGeneration,
    openStorageFile,
    storageFileChecks,
} from '@algorandfoundation/react-native-keystore'
import {
    logger,
    migrationId,
    reportMigrationOutcome,
} from '@perawallet/wallet-core-shared'

export type KeystoreFile = ReturnType<typeof openStorageFile>

const reported = new Set<string>()

const reportDamagedKeystoreFile = (
    id: string,
    check: 'preserved' | 'unpreserved',
): void => {
    reportMigrationOutcome({
        mechanism: 'persisted-store',
        migrationId: migrationId(`key-value-file/${id}`),
        operation: 'run',
        ...(check === 'preserved'
            ? ({ outcome: 'deferred', reason: 'corrupt' } as const)
            : ({ outcome: 'failed', reason: 'write-failed' } as const)),
    })
}

/** The keystore package opens its own files on import, before anything can report. */
const reportNewDamage = (): void => {
    for (const [id, check] of storageFileChecks()) {
        if (check !== 'preserved' && check !== 'unpreserved') continue
        if (reported.has(id)) continue
        reported.add(id)
        reportDamagedKeystoreFile(id, check)
    }
}

export const openKeystoreFile = (
    ...args: Parameters<typeof openStorageFile>
): KeystoreFile => {
    const storage = openStorageFile(...args)
    reportNewDamage()
    return storage
}

export const wasKeystoreFileDamaged = (id: string): boolean => {
    const check = storageFileChecks().get(id)
    return check === 'preserved' || check === 'unpreserved'
}

/** The keystore was left closed: it is damaged and could not be copied aside. */
export const isKeystoreFileUnopened = (): boolean =>
    storageFileChecks().get(nameInGeneration('keystore')) === 'unpreserved'

/** Never throws: a note that stays only repeats the check at the next launch. */
export const forgetKeystoreFileDamage = (id: string): void => {
    try {
        forgetStorageFileDamage(id)
    } catch {
        // No error object: its message could quote a path.
        logger.warn('The note of a damaged keystore could not be removed', {
            id,
        })
    }
}

/** Never throws: the copies are sealed by a master key the wipe also deletes. */
export const discardPreservedKeystoreFiles = (ids: readonly string[]): void => {
    for (const id of ids) {
        try {
            discardPreservedStorageFiles(id)
        } catch {
            // No error object: its message could quote a path.
            logger.warn('A preserved keystore copy outlived the wipe', { id })
        }
    }
}
