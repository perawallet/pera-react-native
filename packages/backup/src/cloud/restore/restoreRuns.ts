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

import { BackupSyncAbortedError } from '../sync/types'

let stopEpoch = 0
const runs = new Set<Promise<unknown>>()

export const throwIfAborted = (isAborted?: () => boolean): void => {
    if (isAborted?.()) throw new BackupSyncAbortedError()
}

/** The sync manager never sees a restore, so a stop reaches one through here. */
export const trackRestore = async <T>(
    restore: (isAborted: () => boolean) => Promise<T>,
): Promise<T> => {
    const epoch = stopEpoch
    const run = restore(() => stopEpoch !== epoch)
    runs.add(run)
    try {
        return await run
    } finally {
        runs.delete(run)
    }
}

/** Resolves once every restore under way has ended. */
export const stopRestores = async (): Promise<void> => {
    stopEpoch += 1
    await Promise.allSettled([...runs])
}
