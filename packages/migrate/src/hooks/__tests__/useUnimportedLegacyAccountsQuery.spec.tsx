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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderHook, waitFor } from '@testing-library/react'
import {
    onlineManager,
    QueryClient,
    QueryClientProvider,
} from '@tanstack/react-query'

const { hasLegacyData, getCompletedStepVersions } = vi.hoisted(() => ({
    hasLegacyData: vi.fn(),
    getCompletedStepVersions: vi.fn(),
}))

vi.mock('@perawallet/wallet-extension-provider', () => ({
    getProvider: () => ({
        migration: {
            hasLegacyData,
            getCompletedStepVersions,
            isMigrationComplete: async () => false,
        },
        deviceInfo: { getDevicePlatform: () => 'ios' },
    }),
}))

import { MIGRATION_STEP_TARGET_VERSIONS } from '../../migrate/stepVersions'
import { useMigrationGateStore } from '../../store'
import { useUnimportedLegacyAccountsQuery } from '../useUnimportedLegacyAccountsQuery'

const renderCheck = () => {
    const client = new QueryClient()
    return renderHook(() => useUnimportedLegacyAccountsQuery(), {
        wrapper: ({ children }: { children: React.ReactNode }) => (
            <QueryClientProvider client={client}>
                {children}
            </QueryClientProvider>
        ),
    })
}

describe('useUnimportedLegacyAccountsQuery', () => {
    beforeEach(() => {
        hasLegacyData.mockReset().mockResolvedValue(true)
        getCompletedStepVersions.mockReset().mockResolvedValue(null)
    })

    afterEach(() => onlineManager.setOnline(true))

    it('reports accounts never imported, offline too', async () => {
        onlineManager.setOnline(false)

        const { result } = renderCheck()

        await waitFor(() =>
            expect(result.current.mayHaveUnimportedAccounts).toBe(true),
        )
    })

    it('reports them until the device has answered', () => {
        hasLegacyData.mockReturnValue(new Promise(() => {}))

        const { result } = renderCheck()

        expect(result.current.mayHaveUnimportedAccounts).toBe(true)
    })

    it('reports them when the device can not be read', async () => {
        getCompletedStepVersions.mockRejectedValue(new Error('unreadable'))

        const { result } = renderCheck()

        await waitFor(() =>
            expect(result.current.mayHaveUnimportedAccounts).toBe(true),
        )
    })

    it.each([
        ['there is no Pera 6 data', false, null],
        [
            'only another step is owed',
            true,
            { ...MIGRATION_STEP_TARGET_VERSIONS, swaps: 0 },
        ],
    ])('reports none when %s', async (_name, isPresent, versions) => {
        useMigrationGateStore.setState({ skippedLegacyAccountRows: 0 })
        hasLegacyData.mockResolvedValue(isPresent)
        getCompletedStepVersions.mockResolvedValue(versions)

        const { result } = renderCheck()

        await waitFor(() =>
            expect(result.current.mayHaveUnimportedAccounts).toBe(false),
        )
    })
})
