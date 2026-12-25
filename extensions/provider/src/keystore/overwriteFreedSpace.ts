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

export type FreedSpaceStore = {
    /** Bytes in use, freed ones included until MMKV compacts. */
    readonly size: number
    set: (key: string, value: string) => void
    remove: (key: string) => unknown
    trim: () => void
}

export const FREED_SPACE_FILLER_KEY = 'pera/freed-space-filler'

/** At least one memory page, below which `trim` leaves the file alone. */
const MIN_FILLER_LENGTH = 65_536

/**
 * Replaces the bytes MMKV keeps after a remove. `trim` alone does not: it skips
 * a one-page file and leaves stale bytes behind the live ones in a larger one.
 *
 * After a `trim` the file is one page or at most twice the bytes in use, so a
 * filler longer than that never fits: MMKV moves the live records to the front
 * and writes the filler over the rest.
 */
export const overwriteFreedSpace = (store: FreedSpaceStore): void => {
    store.trim()
    const length = Math.max(MIN_FILLER_LENGTH, 2 * store.size + 64)
    try {
        store.set(FREED_SPACE_FILLER_KEY, '0'.repeat(length))
    } finally {
        store.remove(FREED_SPACE_FILLER_KEY)
        store.trim()
    }
}
