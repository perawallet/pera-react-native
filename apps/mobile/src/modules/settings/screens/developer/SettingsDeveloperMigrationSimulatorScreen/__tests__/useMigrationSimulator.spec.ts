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

import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MigrationDevTools } from '@perawallet/wallet-extension-platform'
import { useMigrationSimulator } from '../useMigrationSimulator'
import { useMigrationSimulatorStore } from '../useMigrationSimulatorStore'

const mocks = vi.hoisted(() => ({
    devTools: undefined as MigrationDevTools | undefined,
    getMigrationPlans: vi.fn(),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        migration: {
            devTools: mocks.devTools,
            getMigrationPlans: mocks.getMigrationPlans,
        },
    }),
}))

describe('useMigrationSimulator', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        mocks.devTools = undefined
        mocks.getMigrationPlans.mockResolvedValue([])
        useMigrationSimulatorStore.getState().resetState()
    })

    it('reports simulation as supported when the platform exposes dev tools', async () => {
        mocks.devTools = {
            simulateLegacyDatabase: vi.fn(),
            simulatePreSixxAccounts: vi.fn(),
            simulateOrphanedLegacySecrets: vi.fn(),
        }

        const { result } = renderHook(() => useMigrationSimulator())

        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))
        expect(result.current.canSimulate).toBe(true)
    })

    it('reports simulation as unsupported when the platform has no dev tools', async () => {
        const { result } = renderHook(() => useMigrationSimulator())

        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))
        expect(result.current.canSimulate).toBe(false)
    })

    it('defaults to a readable key and no empty store beside the populated one', async () => {
        const { result } = renderHook(() => useMigrationSimulator())

        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))
        expect(result.current.keyFault).toBe('none')
        expect(result.current.includeEmptyStoreBeside).toBe(false)
    })

    it('exposes setters that move the key fault and the empty store toggle', async () => {
        const { result } = renderHook(() => useMigrationSimulator())
        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))

        act(() => {
            result.current.setKeyFault('wrongLength')
            result.current.setIncludeEmptyStoreBeside(true)
        })

        expect(result.current.keyFault).toBe('wrongLength')
        expect(result.current.includeEmptyStoreBeside).toBe(true)
    })

    it('defaults to a readable Keystore key, an openable accounts database and a readable blob', async () => {
        const { result } = renderHook(() => useMigrationSimulator())

        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))
        expect(result.current.keystoreFault).toBe('none')
        expect(result.current.corruptAccountsDatabase).toBe(false)
        expect(result.current.preSixxBlobFault).toBe('none')
    })

    it('exposes setters that move the Android faults', async () => {
        const { result } = renderHook(() => useMigrationSimulator())
        await waitFor(() => expect(result.current.isLoadingPlans).toBe(false))

        act(() => {
            result.current.setKeystoreFault('missing')
            result.current.setCorruptAccountsDatabase(true)
            result.current.setPreSixxBlobFault('partlyParseable')
        })

        expect(result.current.keystoreFault).toBe('missing')
        expect(result.current.corruptAccountsDatabase).toBe(true)
        expect(result.current.preSixxBlobFault).toBe('partlyParseable')
    })
})
