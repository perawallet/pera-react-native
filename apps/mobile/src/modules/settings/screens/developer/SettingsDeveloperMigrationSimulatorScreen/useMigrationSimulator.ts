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

import { useEffect } from 'react'
import type {
    LegacyKeyFault,
    LegacyKeystoreFault,
    LegacyPreSixxBlobFault,
    MigrationPlanSummary,
} from '@perawallet/wallet-extension-platform'
import { getProvider } from '@perawallet/wallet-extension-provider'
import type { Nullable } from '@perawallet/wallet-core-shared'
import {
    useMigrationSimulatorStore,
    type ResultRow,
} from './useMigrationSimulatorStore'

type UseMigrationSimulatorResult = {
    plans: MigrationPlanSummary[]
    isLoadingPlans: boolean
    loadError: Nullable<Error>
    selectedVersions: Record<string, number>
    setSelectedVersion: (dbName: string, version: number) => void
    includeUnroutable: boolean
    setIncludeUnroutable: (value: boolean) => void
    includeAuthState: boolean
    setIncludeAuthState: (value: boolean) => void
    storeInAppSandbox: boolean
    setStoreInAppSandbox: (value: boolean) => void
    keyFault: LegacyKeyFault
    setKeyFault: (value: LegacyKeyFault) => void
    includeEmptyStoreBeside: boolean
    setIncludeEmptyStoreBeside: (value: boolean) => void
    keystoreFault: LegacyKeystoreFault
    setKeystoreFault: (value: LegacyKeystoreFault) => void
    corruptAccountsDatabase: boolean
    setCorruptAccountsDatabase: (value: boolean) => void
    preSixxBlobFault: LegacyPreSixxBlobFault
    setPreSixxBlobFault: (value: LegacyPreSixxBlobFault) => void
    lastGenerated: Record<string, { version: number; at: number }>
    results: ResultRow[]
    isWorking: boolean
    canSimulate: boolean
    generate: () => Promise<void>
    generatePreSixxAccounts: () => Promise<void>
    generateOrphanedSecrets: () => Promise<void>
    reset: () => Promise<void>
}

export const useMigrationSimulator = (): UseMigrationSimulatorResult => {
    const loadPlansIfNeeded = useMigrationSimulatorStore(
        state => state.loadPlansIfNeeded,
    )
    useEffect(() => {
        void loadPlansIfNeeded()
    }, [loadPlansIfNeeded])

    const plans = useMigrationSimulatorStore(state => state.plans)
    const isLoadingPlans = useMigrationSimulatorStore(
        state => state.isLoadingPlans,
    )
    const loadError = useMigrationSimulatorStore(state => state.loadError)
    const selectedVersions = useMigrationSimulatorStore(
        state => state.selectedVersions,
    )
    const includeUnroutable = useMigrationSimulatorStore(
        state => state.includeUnroutable,
    )
    const includeAuthState = useMigrationSimulatorStore(
        state => state.includeAuthState,
    )
    const storeInAppSandbox = useMigrationSimulatorStore(
        state => state.storeInAppSandbox,
    )
    const setStoreInAppSandbox = useMigrationSimulatorStore(
        state => state.setStoreInAppSandbox,
    )
    const keyFault = useMigrationSimulatorStore(state => state.keyFault)
    const setKeyFault = useMigrationSimulatorStore(state => state.setKeyFault)
    const includeEmptyStoreBeside = useMigrationSimulatorStore(
        state => state.includeEmptyStoreBeside,
    )
    const setIncludeEmptyStoreBeside = useMigrationSimulatorStore(
        state => state.setIncludeEmptyStoreBeside,
    )
    const keystoreFault = useMigrationSimulatorStore(
        state => state.keystoreFault,
    )
    const setKeystoreFault = useMigrationSimulatorStore(
        state => state.setKeystoreFault,
    )
    const corruptAccountsDatabase = useMigrationSimulatorStore(
        state => state.corruptAccountsDatabase,
    )
    const setCorruptAccountsDatabase = useMigrationSimulatorStore(
        state => state.setCorruptAccountsDatabase,
    )
    const preSixxBlobFault = useMigrationSimulatorStore(
        state => state.preSixxBlobFault,
    )
    const setPreSixxBlobFault = useMigrationSimulatorStore(
        state => state.setPreSixxBlobFault,
    )
    const lastGenerated = useMigrationSimulatorStore(
        state => state.lastGenerated,
    )
    const results = useMigrationSimulatorStore(state => state.results)
    const isWorking = useMigrationSimulatorStore(state => state.isWorking)
    const setSelectedVersion = useMigrationSimulatorStore(
        state => state.setSelectedVersion,
    )
    const setIncludeUnroutable = useMigrationSimulatorStore(
        state => state.setIncludeUnroutable,
    )
    const setIncludeAuthState = useMigrationSimulatorStore(
        state => state.setIncludeAuthState,
    )
    const generate = useMigrationSimulatorStore(state => state.generate)
    const generatePreSixxAccounts = useMigrationSimulatorStore(
        state => state.generatePreSixxAccounts,
    )
    const generateOrphanedSecrets = useMigrationSimulatorStore(
        state => state.generateOrphanedSecrets,
    )
    const reset = useMigrationSimulatorStore(state => state.reset)
    const canSimulate = getProvider().migration.devTools !== undefined

    return {
        plans,
        isLoadingPlans,
        loadError,
        selectedVersions,
        setSelectedVersion,
        includeUnroutable,
        setIncludeUnroutable,
        includeAuthState,
        setIncludeAuthState,
        storeInAppSandbox,
        setStoreInAppSandbox,
        keyFault,
        setKeyFault,
        includeEmptyStoreBeside,
        setIncludeEmptyStoreBeside,
        keystoreFault,
        setKeystoreFault,
        corruptAccountsDatabase,
        setCorruptAccountsDatabase,
        preSixxBlobFault,
        setPreSixxBlobFault,
        lastGenerated,
        results,
        isWorking,
        canSimulate,
        generate,
        generatePreSixxAccounts,
        generateOrphanedSecrets,
        reset,
    }
}
