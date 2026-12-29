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
import { AppState, type AppStateStatus } from 'react-native'

// Ensure the platform constants module is not intercepted by any prior mock.
vi.unmock('@perawallet/wallet-extension-platform')

import { renderWithNavigation } from '@test-utils/renderWithNavigation'
import { withAgeGate } from '@components/AgeGated'
import { STALL_LIMIT_MS } from '@hooks/useHasStalled'
import { DiscoverHomeScreen } from '@modules/discover/routes'
import { StakingScreen } from '@modules/staking'
import { useAgeGateStore } from '@perawallet/wallet-core-device'
import { getProvider } from '@perawallet/wallet-extension-provider'

// The gate is applied at the navigator via withAgeGate (screens no longer
// self-wrap), so exercise the gated screen as it is registered in the routes.
const GatedDiscoverScreen = withAgeGate(DiscoverHomeScreen)
const GatedStakingScreen = withAgeGate(StakingScreen)

// Above the hook's repeat delay, which waitFor's default timeout does not cover.
const DEFERRED_WAIT_TIMEOUT_MS = 3000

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

describe('Flow: Staking — age check that cannot run yet', () => {
    type Answer = {
        status: 'unknown'
        source: 'platform'
        isDeferred?: boolean
    }

    const unknown: Answer = { status: 'unknown', source: 'platform' }
    const deferred: Answer = { ...unknown, isDeferred: true }

    const askPlatform = () => vi.mocked(getProvider().ageGate.requestAgeRange)

    beforeEach(() => {
        void act(() => useAgeGateStore.getState().resetState())
        askPlatform().mockClear()
    })

    afterEach(() => {
        void act(() => useAgeGateStore.getState().resetState())
        askPlatform().mockReset().mockResolvedValue(unknown)
        vi.restoreAllMocks()
        vi.useRealTimers()
    })

    const expectLoadingWithoutDecision = () => {
        expect(screen.getByTestId('age-gate-loading')).toBeTruthy()
        expect(screen.queryByTestId('age-gate-retry')).toBeNull()
        expect(screen.queryByTestId('age-gate-declaration')).toBeNull()
        expect(useAgeGateStore.getState().status).toBeNull()
    }

    it('Given the app is in the background, when Staking opens, then it keeps loading and asks the age once the app is active', async () => {
        const listeners = new Set<(state: AppStateStatus) => void>()
        vi.spyOn(AppState, 'addEventListener').mockImplementation(
            (_type, listener) => {
                const onChange = listener as (state: AppStateStatus) => void
                listeners.add(onChange)
                return {
                    remove: () => listeners.delete(onChange),
                } as unknown as ReturnType<typeof AppState.addEventListener>
            },
        )
        const currentState = vi
            .spyOn(AppState, 'currentState', 'get')
            .mockReturnValue('background')

        renderWithNavigation(GatedStakingScreen, 'Staking')

        await waitFor(() => screen.getByTestId('age-gate-loading'))
        expectLoadingWithoutDecision()
        expect(askPlatform()).not.toHaveBeenCalled()

        currentState.mockReturnValue('active')
        await act(async () => {
            for (const listener of [...listeners]) listener('active')
        })

        await waitFor(() => screen.getByTestId('age-gate-declaration'))
    })

    it('Given the age prompt cannot be shown yet, when Staking opens, then the question shows by itself once it can', async () => {
        askPlatform().mockResolvedValue(deferred)

        renderWithNavigation(GatedStakingScreen, 'Staking')

        await waitFor(() => expect(askPlatform()).toHaveBeenCalled())
        expectLoadingWithoutDecision()

        askPlatform().mockResolvedValue(unknown)

        await waitFor(() => screen.getByTestId('age-gate-declaration'), {
            timeout: DEFERRED_WAIT_TIMEOUT_MS,
        })
    })

    it('Given the age check never returns, when 30 seconds pass, then the user can re-check', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        let answerLate: (answer: Answer) => void = () => undefined
        askPlatform().mockReturnValueOnce(
            new Promise<Answer>(resolve => {
                answerLate = resolve
            }),
        )
        renderWithNavigation(GatedStakingScreen, 'Staking')
        await waitFor(() => expect(askPlatform()).toHaveBeenCalledTimes(1))
        expect(screen.queryByTestId('age-gate-loading-retry')).toBeNull()

        await act(() => vi.advanceTimersByTimeAsync(STALL_LIMIT_MS))
        expectLoadingWithoutDecision()
        fireEvent.click(screen.getByTestId('age-gate-loading-retry'))

        await waitFor(() => screen.getByTestId('age-gate-declaration'))
        expect(askPlatform()).toHaveBeenCalledTimes(2)
        // The open request is module state, so it is settled for later specs.
        await act(async () => answerLate(deferred))
    })
})
