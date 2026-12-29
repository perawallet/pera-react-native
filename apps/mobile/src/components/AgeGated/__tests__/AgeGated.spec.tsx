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

import { fireEvent, render, screen } from '@test-utils/render'
import { Text } from 'react-native'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const useAgeGate = vi.fn()
vi.mock('@modules/age-gate/hooks/useAgeGate', () => ({
    useAgeGate: () => useAgeGate(),
}))

import { AgeGated } from '../AgeGated'

const baseHook = {
    status: 'unknown' as const,
    isAdult: false,
    isChecking: false,
    hasStalled: false,
    retry: vi.fn(),
}

const renderGate = () =>
    render(
        <AgeGated>
            <Text>gated content</Text>
        </AgeGated>,
    )

describe('AgeGated', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('renders children when adult', () => {
        useAgeGate.mockReturnValue({
            ...baseHook,
            status: 'adult',
            isAdult: true,
        })

        renderGate()

        expect(screen.getByText('gated content')).toBeTruthy()
    })

    it('renders the restricted fallback when minor', () => {
        useAgeGate.mockReturnValue({ ...baseHook, status: 'minor' })

        renderGate()

        expect(screen.queryByText('gated content')).toBeNull()
        expect(screen.getByTestId('age-gate-retry')).toBeTruthy()
    })

    it('shows loading, not the restricted fallback, while there is no decision', () => {
        useAgeGate.mockReturnValue({ ...baseHook, isChecking: true })

        renderGate()

        expect(screen.queryByText('gated content')).toBeNull()
        expect(screen.getByTestId('age-gate-loading')).toBeTruthy()
        expect(screen.queryByTestId('age-gate-retry')).toBeNull()
        expect(screen.queryByTestId('age-gate-loading-retry')).toBeNull()
    })

    it('offers a retry on the loading screen once the check has stalled', () => {
        const retry = vi.fn()
        useAgeGate.mockReturnValue({
            ...baseHook,
            isChecking: true,
            hasStalled: true,
            retry,
        })

        renderGate()
        fireEvent.click(screen.getByTestId('age-gate-loading-retry'))

        expect(retry).toHaveBeenCalledTimes(1)
    })
})
