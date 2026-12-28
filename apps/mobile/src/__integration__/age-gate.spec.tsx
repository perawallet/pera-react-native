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

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, screen, waitFor } from '@testing-library/react'

// Ensure the platform constants module is not intercepted by any prior mock.
vi.unmock('@perawallet/wallet-extension-platform')

import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { withAgeGate } from '@components/AgeGated'
import { DiscoverHomeScreen } from '@modules/discover/routes'
import { StakingScreen } from '@modules/staking'
import { useAgeGateStore } from '@perawallet/wallet-core-device'
import { getProvider } from '@perawallet/wallet-extension-provider'

// The gate is applied at the navigator via withAgeGate (screens no longer
// self-wrap), so exercise the gated screen as it is registered in the routes.
const GatedDiscoverScreen = withAgeGate(DiscoverHomeScreen)
const GatedStakingScreen = withAgeGate(StakingScreen)

describe('Flow: Discover — age gate', () => {
    beforeEach(() => {
        // Start each test from a clean unknown state so the gate always runs.
        // resetState is synchronous; void marks the act() return as ignored.
        void act(() => useAgeGateStore.getState().resetState())
    })

    afterEach(() => {
        void act(() => useAgeGateStore.getState().resetState())
    })

    it('Given age is unknown, when Discover mounts, then the self-declaration sheet appears', async () => {
        renderWithNavigation(GatedDiscoverScreen, 'Discover')

        await waitFor(() => {
            expect(screen.getByTestId('age-gate-declaration')).toBeTruthy()
        })
    })

    it('Given the declaration sheet is open, when the user presses No, then the restricted fallback appears', async () => {
        renderWithNavigation(GatedDiscoverScreen, 'Discover')

        await waitFor(() => screen.getByTestId('age-gate-declaration'))

        fireEvent.click(screen.getByText('age_gate.declare.no'))

        await waitFor(() => {
            expect(screen.getByTestId('age-gate-retry')).toBeTruthy()
        })
    })
})

describe('Flow: Staking — age prompt unavailable', () => {
    const askPlatform = () => vi.mocked(getProvider().ageGate.requestAgeRange)

    const deferOnce = () =>
        askPlatform().mockResolvedValueOnce({
            status: 'unknown',
            source: 'platform',
            isDeferred: true,
        })

    beforeEach(() => {
        void act(() => useAgeGateStore.getState().resetState())
    })

    afterEach(() => {
        void act(() => useAgeGateStore.getState().resetState())
    })

    it('Given the age prompt cannot be shown, when Staking mounts, then it stays locked with a re-check button and saves no decision', async () => {
        deferOnce()

        renderWithNavigation(GatedStakingScreen, 'Staking')

        await waitFor(() => {
            expect(screen.getByTestId('age-gate-retry')).toBeTruthy()
        })
        expect(screen.queryByTestId('age-gate-declaration')).toBeNull()
        expect(useAgeGateStore.getState().status).toBeNull()
    })

    it('Given an earlier visit could not show the prompt, when the user comes back to Staking, then the check runs again and offers self-declaration', async () => {
        deferOnce()
        const firstVisit = renderWithNavigation(GatedStakingScreen, 'Staking')
        await waitFor(() => screen.getByTestId('age-gate-retry'))
        firstVisit.unmount()

        renderWithNavigation(GatedStakingScreen, 'Staking')

        await waitFor(() => {
            expect(screen.getByTestId('age-gate-declaration')).toBeTruthy()
        })
    })
})
