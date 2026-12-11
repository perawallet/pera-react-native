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

import type {
    LegacyKeyFault,
    LegacyKeystoreFault,
    LegacyPreSixxBlobFault,
    MigrationDevTools,
    MigrationPlanSummary,
} from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'
import {
    registerStore,
    toError,
    type Nullable,
} from '@perawallet/wallet-core-shared'
import { create } from 'zustand'

export type SimulationOutcome =
    | { kind: 'pending' }
    | { kind: 'success'; version: number; at: number }
    | { kind: 'done'; detail: string; at: number }
    | { kind: 'error'; message: string }

export type ResultRow = {
    dbName: string
    outcome: SimulationOutcome
}

type MigrationSimulatorState = {
    plans: MigrationPlanSummary[]
    isLoadingPlans: boolean
    hasLoadedPlans: boolean
    loadError: Nullable<Error>
    selectedVersions: Record<string, number>
    includeUnroutable: boolean
    includeAuthState: boolean
    storeInAppSandbox: boolean
    keyFault: LegacyKeyFault
    includeEmptyStoreBeside: boolean
    keystoreFault: LegacyKeystoreFault
    corruptAccountsDatabase: boolean
    preSixxBlobFault: LegacyPreSixxBlobFault
    lastGenerated: Record<string, { version: number; at: number }>
    results: ResultRow[]
    isWorking: boolean
}

type MigrationSimulatorActions = {
    loadPlansIfNeeded: () => Promise<void>
    setSelectedVersion: (dbName: string, version: number) => void
    setIncludeUnroutable: (value: boolean) => void
    setIncludeAuthState: (value: boolean) => void
    setStoreInAppSandbox: (value: boolean) => void
    setKeyFault: (value: LegacyKeyFault) => void
    setIncludeEmptyStoreBeside: (value: boolean) => void
    setKeystoreFault: (value: LegacyKeystoreFault) => void
    setCorruptAccountsDatabase: (value: boolean) => void
    setPreSixxBlobFault: (value: LegacyPreSixxBlobFault) => void
    generate: () => Promise<void>
    generatePreSixxAccounts: () => Promise<void>
    generateOrphanedSecrets: () => Promise<void>
    reset: () => Promise<void>
    resetState: () => void
}

type MigrationSimulatorStore = MigrationSimulatorState &
    MigrationSimulatorActions

const initialState: MigrationSimulatorState = {
    plans: [],
    isLoadingPlans: true,
    hasLoadedPlans: false,
    loadError: null,
    selectedVersions: {},
    includeUnroutable: false,
    includeAuthState: false,
    storeInAppSandbox: false,
    keyFault: 'none',
    includeEmptyStoreBeside: false,
    keystoreFault: 'none',
    corruptAccountsDatabase: false,
    preSixxBlobFault: 'none',
    lastGenerated: {},
    results: [],
    isWorking: false,
}

let loadInFlight = false

const runFixture = async (
    set: (partial: Partial<MigrationSimulatorState>) => void,
    label: string,
    detail: string,
    write: (devTools: MigrationDevTools) => Promise<void>,
) => {
    const devTools = getProvider().migration.devTools
    if (!devTools) return
    set({ isWorking: true })
    try {
        await write(devTools)
        set({
            results: [
                {
                    dbName: label,
                    outcome: { kind: 'done', detail, at: Date.now() },
                },
            ],
        })
    } catch (err) {
        set({
            results: [
                {
                    dbName: label,
                    outcome: { kind: 'error', message: toError(err).message },
                },
            ],
        })
    } finally {
        set({ isWorking: false })
    }
}

export const useMigrationSimulatorStore = create<MigrationSimulatorStore>()(
    (set, get) => ({
        ...initialState,
        loadPlansIfNeeded: async () => {
            if (get().hasLoadedPlans || loadInFlight) return
            loadInFlight = true
            try {
                const result = await getProvider().migration.getMigrationPlans()
                const defaults: Record<string, number> = {}
                for (const p of result) {
                    defaults[p.dbName] = p.oldestSupported
                }
                set({
                    plans: result,
                    selectedVersions: defaults,
                    isLoadingPlans: false,
                    hasLoadedPlans: true,
                })
            } catch (err) {
                set({
                    loadError: toError(err),
                    isLoadingPlans: false,
                    hasLoadedPlans: true,
                })
            } finally {
                loadInFlight = false
            }
        },
        setSelectedVersion: (dbName, version) => {
            set(state => ({
                selectedVersions: {
                    ...state.selectedVersions,
                    [dbName]: version,
                },
            }))
        },
        setIncludeUnroutable: value => set({ includeUnroutable: value }),
        setIncludeAuthState: value => set({ includeAuthState: value }),
        setStoreInAppSandbox: value => set({ storeInAppSandbox: value }),
        setKeyFault: value => set({ keyFault: value }),
        setIncludeEmptyStoreBeside: value =>
            set({ includeEmptyStoreBeside: value }),
        setKeystoreFault: value => set({ keystoreFault: value }),
        setCorruptAccountsDatabase: value =>
            set({ corruptAccountsDatabase: value }),
        setPreSixxBlobFault: value => set({ preSixxBlobFault: value }),
        generate: async () => {
            const {
                plans,
                selectedVersions,
                includeUnroutable,
                includeAuthState,
                storeInAppSandbox,
                keyFault,
                includeEmptyStoreBeside,
                keystoreFault,
                corruptAccountsDatabase,
            } = get()
            const devTools = getProvider().migration.devTools
            if (!devTools || plans.length === 0) return
            set({
                isWorking: true,
                results: plans.map(plan => ({
                    dbName: plan.dbName,
                    outcome: { kind: 'pending' } as const,
                })),
            })
            const next: ResultRow[] = []
            const successful: Record<string, { version: number; at: number }> =
                {}
            for (const plan of plans) {
                const version =
                    selectedVersions[plan.dbName] ?? plan.oldestSupported
                try {
                    await devTools.simulateLegacyDatabase({
                        dbName: plan.dbName,
                        version,
                        includeUnroutableAccounts: includeUnroutable,
                        includeAuthState,
                        storeInAppSandbox,
                        keyFault,
                        includeEmptyStoreBeside,
                        keystoreFault,
                        corruptAccountsDatabase,
                    })
                    const at = Date.now()
                    next.push({
                        dbName: plan.dbName,
                        outcome: { kind: 'success', version, at },
                    })
                    successful[plan.dbName] = { version, at }
                } catch (err) {
                    next.push({
                        dbName: plan.dbName,
                        outcome: {
                            kind: 'error',
                            message: toError(err).message,
                        },
                    })
                }
            }
            set(state => ({
                results: next,
                lastGenerated: { ...state.lastGenerated, ...successful },
                isWorking: false,
            }))
        },
        generatePreSixxAccounts: async () => {
            await runFixture(
                set,
                'pre-6.x accounts',
                'blob written',
                devTools =>
                    devTools.simulatePreSixxAccounts({
                        blobFault: get().preSixxBlobFault,
                    }),
            )
        },
        generateOrphanedSecrets: async () => {
            await runFixture(
                set,
                'orphaned Keychain',
                'secrets written, store deleted',
                devTools => devTools.simulateOrphanedLegacySecrets(),
            )
        },
        reset: async () => {
            set({ isWorking: true })
            try {
                await getProvider().migration.resetLegacyData()
                const plans = get().plans
                set({
                    lastGenerated: {},
                    results: plans.map(plan => ({
                        dbName: plan.dbName,
                        outcome: {
                            kind: 'success',
                            version: 0,
                            at: Date.now(),
                        } as const,
                    })),
                })
            } catch (err) {
                set({
                    results: [
                        {
                            dbName: 'reset',
                            outcome: {
                                kind: 'error',
                                message: toError(err).message,
                            },
                        },
                    ],
                })
            } finally {
                set({ isWorking: false })
            }
        },
        resetState: () => {
            loadInFlight = false
            set(initialState)
        },
    }),
)

registerStore({
    name: 'migration-simulator-store',
    clearStorage: () => {},
    resetState: () => useMigrationSimulatorStore.getState().resetState(),
})
