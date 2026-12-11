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

// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

const { hasLegacyDataMock, getCompletedStepVersionsMock, isFlagOnMock } =
    vi.hoisted(() => ({
        hasLegacyDataMock: vi.fn(),
        getCompletedStepVersionsMock: vi.fn(),
        isFlagOnMock: vi.fn(),
    }))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        migration: {
            hasLegacyData: hasLegacyDataMock,
            isMigrationComplete: vi.fn().mockResolvedValue(false),
            getCompletedStepVersions: getCompletedStepVersionsMock,
        },
        deviceInfo: { getDevicePlatform: () => 'ios' },
    }),
}))

vi.mock('@perawallet/wallet-core-remote-config', () => ({
    useRemoteConfigBooleanValue: () => isFlagOnMock(),
    RemoteConfigKeys: { pera_7_migration: 'pera_7_migration' },
}))

import { useLegacyImportAvailabilityQuery } from '../useLegacyImportAvailabilityQuery'
import {
    ALL_MIGRATION_STEPS,
    MIGRATION_STEP_TARGET_VERSIONS,
} from '../../migrate/stepVersions'

const renderAvailability = () => {
    const queryClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
    })
    const wrapper = ({ children }: { children: React.ReactNode }) => (
        <QueryClientProvider client={queryClient}>
            {children}
        </QueryClientProvider>
    )
    return renderHook(() => useLegacyImportAvailabilityQuery(), { wrapper })
}

describe('useLegacyImportAvailabilityQuery', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        isFlagOnMock.mockReturnValue(true)
        hasLegacyDataMock.mockResolvedValue(true)
        getCompletedStepVersionsMock.mockResolvedValue(null)
    })

    it('is available with the flag on, legacy data and a step below target', async () => {
        const { result } = renderAvailability()

        await waitFor(() => {
            expect(result.current.isImportAvailable).toBe(true)
        })
    })

    it('is unavailable when every step is at target', async () => {
        getCompletedStepVersionsMock.mockResolvedValue(
            Object.fromEntries(
                ALL_MIGRATION_STEPS.map(step => [
                    step,
                    MIGRATION_STEP_TARGET_VERSIONS[step],
                ]),
            ),
        )

        const { result } = renderAvailability()

        await waitFor(() => {
            expect(hasLegacyDataMock).toHaveBeenCalled()
        })
        await waitFor(() => {
            expect(getCompletedStepVersionsMock).toHaveBeenCalled()
        })
        expect(result.current.isImportAvailable).toBe(false)
    })

    it('is unavailable without reading anything when the flag is off', () => {
        isFlagOnMock.mockReturnValue(false)

        const { result } = renderAvailability()

        expect(result.current.isImportAvailable).toBe(false)
        expect(hasLegacyDataMock).not.toHaveBeenCalled()
    })

    it('is unavailable when the legacy data read rejects', async () => {
        hasLegacyDataMock.mockRejectedValue(new Error('boom'))

        const { result } = renderAvailability()

        await waitFor(() => {
            expect(hasLegacyDataMock).toHaveBeenCalled()
        })
        expect(result.current.isImportAvailable).toBe(false)
    })
})
