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
    logger,
    withTimeout,
    type Nullable,
    type Optional,
} from '@perawallet/wallet-core-shared'
import {
    countGenerationRows,
    deleteOtherGenerations,
    writePhishingListGeneration,
} from './db/repository'
import { nextPhishingListGeneration } from './generation'
import type { PhishingListSnapshot, PhishingListSourceId } from './models'
import { PHISHING_LIST_SOURCES } from './sources'
import { usePhishingListStore } from './store/store'

export type EnsurePhishingListsSeededOptions = {
    loadSnapshot?: () => Promise<PhishingListSnapshot>
}

// Loaded on demand: the snapshot is megabytes, and only a fresh install or a
// wiped database ever reads it.
export const loadBundledPhishingLists =
    async (): Promise<PhishingListSnapshot> => {
        const module = await import('./bundled/phishing-lists.json')
        return (module.default ?? module) as PhishingListSnapshot
    }

const splitLines = (value: string): string[] =>
    value ? value.split('\n').filter(line => line.length > 0) : []

// Generations already confirmed to hold rows, so the hot path skips the count.
const confirmedGenerations = new Map<PhishingListSourceId, number>()

const needsSeeding = async (source: PhishingListSourceId): Promise<boolean> => {
    const state = usePhishingListStore.getState().sources[source]
    if (!state) return true
    if (confirmedGenerations.get(source) === state.generation) return false
    const rows = await countGenerationRows({
        source,
        generation: state.generation,
    })
    if (rows === 0) return true
    confirmedGenerations.set(source, state.generation)
    return false
}

const seedMissingSources = async (
    loadSnapshot: () => Promise<PhishingListSnapshot>,
): Promise<void> => {
    const missing: PhishingListSourceId[] = []
    for (const { id } of PHISHING_LIST_SOURCES) {
        if (await needsSeeding(id)) missing.push(id)
    }
    if (missing.length === 0) return

    const snapshot = await loadSnapshot()
    for (const source of missing) {
        const lists = snapshot.sources[source]
        const generation = nextPhishingListGeneration()
        await writePhishingListGeneration({
            source,
            generation,
            entries: {
                deny: splitLines(lists.deny),
                allow: splitLines(lists.allow),
                impersonationTargets: splitLines(lists.impersonationTargets),
                addresses: splitLines(lists.addresses),
            },
        })
        // refreshedAt 0 makes the first online check download a fresh copy.
        usePhishingListStore.getState().activateGeneration(source, {
            generation,
            refreshedAt: 0,
            origin: 'bundled',
        })
        confirmedGenerations.set(source, generation)
        await deleteOtherGenerations({ source, keepGeneration: generation })
        logger.debug('[site-safety] seeded bundled phishing list', { source })
    }
}

export const SEED_WAIT_TIMEOUT_MS = 30_000
export const LIST_ARRIVAL_TIMEOUT_MS = 10_000

let inFlight: Nullable<Promise<void>> = null
// Set only where a seed has run, which is the context that writes the lists.
let latestSeedSettled: Optional<Promise<void>>

/**
 * Writes the bundled lists for any source with no usable copy: a fresh install,
 * a wiped database, or a first launch offline. Safe to call on every check.
 */
export const ensurePhishingListsSeeded = (
    options: EnsurePhishingListsSeededOptions = {},
): Promise<void> => {
    if (!inFlight) {
        inFlight = seedMissingSources(
            options.loadSnapshot ?? loadBundledPhishingLists,
        ).finally(() => {
            inFlight = null
        })
        latestSeedSettled = withTimeout(
            inFlight,
            SEED_WAIT_TIMEOUT_MS,
            'Seeding the phishing lists',
        ).catch(() => {})
    }
    return inFlight
}

const hasEveryList = (): boolean => {
    const { sources } = usePhishingListStore.getState()
    return PHISHING_LIST_SOURCES.every(({ id }) => sources[id] !== undefined)
}

const whenEveryListArrives = (): Promise<void> => {
    if (hasEveryList()) return Promise.resolve()
    return new Promise(resolve => {
        const finish = (): void => {
            clearTimeout(timer)
            unsubscribe()
            resolve()
        }
        const timer = setTimeout(finish, LIST_ARRIVAL_TIMEOUT_MS)
        const unsubscribe = usePhishingListStore.subscribe(() => {
            if (hasEveryList()) finish()
        })
    })
}

/**
 * Resolves once the lists are as ready as they are going to be; never rejects.
 * Readers wait on this instead of seeding: in the extension several contexts
 * share one database, and only the context running the refresh may write it.
 */
export const whenPhishingListsReady = (): Promise<void> =>
    latestSeedSettled ?? whenEveryListArrives()
