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

import { beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'

const { flag, provider } = vi.hoisted(() => ({
    flag: { value: false },
    provider: {
        migration: {
            hasLegacyData: vi.fn(),
            isMigrationComplete: vi.fn(),
            getCompletedStepVersions: vi.fn(),
            setCompletedStepVersions: vi.fn(),
            getMigrationPlans: vi.fn(),
            devTools: { simulateLegacyDatabase: vi.fn() },
            resetLegacyData: vi.fn(),
        },
        keyValueStorage: {
            getItem: vi.fn(() => null),
            setItem: vi.fn(),
            removeItem: vi.fn(),
        },
        deviceInfo: { getDevicePlatform: () => 'android' },
    },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider,
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    RemoteConfigKeys: { pera_7_migration: 'pera_7_migration' },
    useRemoteConfigBooleanValue: () => flag.value,
}))

import {
    useMigrationGateStore,
    useNeedsMigration,
} from '@perawallet/wallet-core-migrate'
import { plantPera6Data } from '../e2ePera6Fixtures'

describe('plantPera6Data with the gate already mounted', () => {
    beforeEach(() => {
        flag.value = false
        provider.migration.hasLegacyData.mockResolvedValue(true)
        provider.migration.isMigrationComplete.mockResolvedValue(false)
        provider.migration.getCompletedStepVersions.mockResolvedValue(null)
        provider.migration.getMigrationPlans.mockResolvedValue([
            { dbName: 'address_database', oldestSupported: 1 },
        ])
        useMigrationGateStore.getState().resetState()
    })

    it('does not start the import in the running session when the flag turns on', async () => {
        const { result, rerender } = renderHook(() => ({
            gate: useNeedsMigration(),
            setStatus: useMigrationGateStore(state => state.setStatus),
        }))
        await waitFor(() => {
            expect(result.current.gate.isChecking).toBe(false)
        })

        await plantPera6Data(
            () => {
                flag.value = true
            },
            () => result.current.setStatus({ needsMigration: false }),
        )
        rerender()

        await waitFor(() => {
            expect(useMigrationGateStore.getState().isCheckInFlight).toBe(false)
        })
        expect(result.current.gate.needsMigration).toBe(false)
        expect(provider.migration.hasLegacyData).not.toHaveBeenCalled()
    })
})
