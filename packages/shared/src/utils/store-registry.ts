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

interface RegisteredStore {
    name: string
    clearStorage: () => void
    resetState: () => void
}

const registry: RegisteredStore[] = []

/**
 * Registers a store for global lifecycle management.
 * Called by each store at module scope after creation.
 */
export const registerStore = (entry: RegisteredStore): void => {
    registry.push(entry)
}

/**
 * Clears persisted data and resets in-memory state for all registered stores.
 * Used during logout / "delete all data" flows. A store that fails does not
 * keep the others from being cleared.
 * @throws {AggregateError} once every store was tried, if any of them failed.
 */
export const clearAllStores = (options?: { skip?: string[] }): void => {
    const skip = options?.skip
    const failures: unknown[] = []
    for (const store of registry) {
        if (skip?.includes(store.name)) continue
        for (const clear of [store.clearStorage, store.resetState]) {
            try {
                clear()
            } catch (error) {
                failures.push(error)
            }
        }
    }
    if (failures.length > 0) {
        throw new AggregateError(failures, 'Some stores could not be cleared')
    }
}

/**
 * Returns a read-only view of all registered stores.
 */
export const getStoreRegistry = (): ReadonlyArray<RegisteredStore> => registry

/**
 * Resets the registry. For testing only.
 */
export const resetStoreRegistry = (): void => {
    registry.length = 0
}
