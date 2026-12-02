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

import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
    navigation: { navigate: vi.fn() },
    portfolio: { holdings: [] } as unknown,
}))

vi.mock('@react-navigation/native', () => ({
    useNavigation: () => mocks.navigation,
}))

vi.mock('@modules/portfolio', () => ({
    usePortfolio: () => mocks.portfolio,
}))

import { useHomeScreen } from '../useHomeScreen'

describe('useHomeScreen', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('exposes the portfolio', () => {
        const { result } = renderHook(() => useHomeScreen())

        expect(result.current.portfolio).toBe(mocks.portfolio)
    })

    it('opens the send flow at asset selection', () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() => result.current.goToSend())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Send', {
            screen: 'SelectAsset',
        })
    })

    it('opens receive without a preselected chain', () => {
        const { result } = renderHook(() => useHomeScreen())

        act(() => result.current.goToReceive())

        expect(mocks.navigation.navigate).toHaveBeenCalledWith('Receive', {})
    })
})
