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
import { create, type StoreApi, type UseBoundStore } from 'zustand'
import {
    guardedPersist,
    logger,
    registerStore,
    type BaseStoreState,
    type Maybe,
    type WithPersist,
} from '@perawallet/wallet-core-shared'
import { getProvider } from '@perawallet/wallet-extension-provider'

const STORE_NAME = 'analytics-late-results-store'

/** The longest the app follows an order that has not settled. */
export const LATE_RESULT_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

export type LateResult = {
    /** What the final event repeats: catalog values only. */
    properties: Readonly<Record<string, unknown>>
    /** Epoch ms. */
    startedAt: number
}

type LateResultsState = BaseStoreState & {
    /** Keyed by a local order id, which is never sent. */
    results: Record<string, LateResult>
}

export const useLateResultsStore: UseBoundStore<
    WithPersist<StoreApi<LateResultsState>, unknown>
> = create<LateResultsState>()(
    guardedPersist(
        set => ({
            results: {},
            resetState: () => set({ results: {} }),
        }),
        {
            name: STORE_NAME,
            storage: () => getProvider().keyValueStorage,
            version: 1,
            partialize: state => ({ results: state.results }),
        },
    ),
)

registerStore({
    name: STORE_NAME,
    clearStorage: () => useLateResultsStore.persist.clearStorage(),
    resetState: () => useLateResultsStore.getState().resetState(),
})

let isAllowed = false
let consentGeneration = 0

// Another extension page may have written since; every write saves the whole
// store, so an old copy would undo it or report a result twice.
const readResults = (): Record<string, LateResult> => {
    void useLateResultsStore.persist.rehydrate()
    return useLateResultsStore.getState().results
}

const withoutExpired = (
    results: Record<string, LateResult>,
): Record<string, LateResult> => {
    const now = Date.now()
    return Object.fromEntries(
        Object.entries(results).filter(
            ([, { startedAt }]) => now - startedAt < LATE_RESULT_LIFETIME_MS,
        ),
    )
}

/**
 * Follows consent: without it nothing is kept, and what was kept is dropped.
 * Runs at every start, which is also when expired results leave the storage.
 */
export const setLateResultsAllowed = (isGranted: boolean): void => {
    isAllowed = isGranted
    if (!isGranted) consentGeneration += 1
    // A throw here would keep the consent change itself from being saved.
    try {
        const stored = readResults()
        const kept = isGranted ? withoutExpired(stored) : {}
        // An untouched store writes nothing, so a wipe leaves nothing behind.
        if (Object.keys(kept).length === Object.keys(stored).length) return
        useLateResultsStore.setState({ results: kept })
    } catch (error) {
        logger.warn('[analytics] Failed to update the late results', { error })
    }
}

/**
 * Tells whether consent has held since this call. A flow still running when it
 * is withdrawn, or the wallet wiped, must not report under a later consent.
 */
export const watchConsent = (): (() => boolean) => {
    const wasAllowed = isAllowed
    const startedIn = consentGeneration
    return () => wasAllowed && consentGeneration === startedIn
}

/**
 * Keeps what a final event needs until its result is known, across restarts.
 * Returns whether it was kept.
 */
export const keepLateResult = (
    id: string,
    properties: LateResult['properties'],
): boolean => {
    if (!isAllowed) return false
    try {
        useLateResultsStore.setState({
            results: {
                ...withoutExpired(readResults()),
                [id]: { properties, startedAt: Date.now() },
            },
        })
        return true
    } catch (error) {
        logger.warn('[analytics] Failed to keep a late result', { error })
        return false
    }
}

export const hasLateResult = (id: string): boolean =>
    useLateResultsStore.getState().results[id] !== undefined

/**
 * Reads a kept result once; undefined when it was reported, expired or never
 * kept. One younger than `minAgeMs` stays kept.
 */
export const takeLateResult = (id: string, minAgeMs = 0): Maybe<LateResult> => {
    // A list of orders asks for each one, so a miss must not read the storage.
    if (!isAllowed || !hasLateResult(id)) return undefined
    try {
        const { [id]: result, ...rest } = withoutExpired(readResults())
        if (!result || Date.now() - result.startedAt < minAgeMs) {
            return undefined
        }
        useLateResultsStore.setState({ results: rest })
        return result
    } catch (error) {
        logger.warn('[analytics] Failed to read a late result', { error })
        return undefined
    }
}
