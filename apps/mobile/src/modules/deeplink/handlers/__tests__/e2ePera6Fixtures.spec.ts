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

const {
    mockSetConfigOverride,
    mockSimulate,
    mockGetPlans,
    mockResetLegacyData,
    provider,
} = vi.hoisted(() => {
    const mockSimulate = vi.fn()
    const mockGetPlans = vi.fn()
    const mockResetLegacyData = vi.fn()
    return {
        mockSetConfigOverride: vi.fn(),
        mockSimulate,
        mockGetPlans,
        mockResetLegacyData,
        provider: {
            migration: {
                devTools: { simulateLegacyDatabase: mockSimulate } as
                    | { simulateLegacyDatabase: typeof mockSimulate }
                    | undefined,
                getMigrationPlans: mockGetPlans,
                resetLegacyData: mockResetLegacyData,
            },
        },
    }
})

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    RemoteConfigKeys: { pera_7_migration: 'pera_7_migration' },
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => provider,
}))

import { plantPera6Data, resetPera6Data } from '../e2ePera6Fixtures'

const mockSettleGate = vi.fn()

describe('e2ePera6Fixtures', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        provider.migration.devTools = { simulateLegacyDatabase: mockSimulate }
        mockGetPlans.mockResolvedValue([
            { dbName: 'address_database', oldestSupported: 1 },
            { dbName: 'pera_database', oldestSupported: 2 },
        ])
        mockSimulate.mockResolvedValue(undefined)
        mockResetLegacyData.mockResolvedValue(undefined)
    })

    describe('plantPera6Data', () => {
        it('turns the import on and plants every plan at its oldest supported version', async () => {
            await expect(
                plantPera6Data(mockSetConfigOverride, mockSettleGate),
            ).resolves.toBe('applied')

            expect(mockSettleGate).toHaveBeenCalledBefore(mockSetConfigOverride)
            expect(mockSetConfigOverride).toHaveBeenCalledWith(
                'pera_7_migration',
                true,
            )
            expect(mockSimulate).toHaveBeenCalledTimes(2)
            expect(mockSimulate).toHaveBeenNthCalledWith(1, {
                dbName: 'address_database',
                version: 1,
                includeUnroutableAccounts: false,
                includeAuthState: false,
                storeInAppSandbox: false,
                keyFault: 'none',
                includeEmptyStoreBeside: false,
                keystoreFault: 'none',
                corruptAccountsDatabase: false,
            })
            expect(mockSimulate).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({
                    dbName: 'pera_database',
                    version: 2,
                }),
            )
        })

        it('changes nothing when the build has no migration dev tools', async () => {
            provider.migration.devTools = undefined

            await expect(
                plantPera6Data(mockSetConfigOverride, mockSettleGate),
            ).resolves.toBe('unavailable')

            expect(mockSetConfigOverride).not.toHaveBeenCalled()
            expect(mockSimulate).not.toHaveBeenCalled()
        })

        it('changes nothing when the native module reports no plans', async () => {
            mockGetPlans.mockResolvedValue([])

            await expect(
                plantPera6Data(mockSetConfigOverride, mockSettleGate),
            ).resolves.toBe('unavailable')

            expect(mockSetConfigOverride).not.toHaveBeenCalled()
        })

        it('lets a native failure reach the caller', async () => {
            mockSimulate.mockRejectedValue(new Error('keychain denied'))

            await expect(
                plantPera6Data(mockSetConfigOverride, mockSettleGate),
            ).rejects.toThrow('keychain denied')
        })
    })

    describe('resetPera6Data', () => {
        it('removes the flag override and the legacy data', async () => {
            await resetPera6Data(mockSetConfigOverride)

            expect(mockSetConfigOverride).toHaveBeenCalledWith(
                'pera_7_migration',
                null,
            )
            expect(mockResetLegacyData).toHaveBeenCalledTimes(1)
        })
    })
})
