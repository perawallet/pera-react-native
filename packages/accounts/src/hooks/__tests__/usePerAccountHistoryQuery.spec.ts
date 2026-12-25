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
import { renderHook, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { describe, expect, it, beforeEach, vi } from 'vitest'
import type { ChainScope } from '@perawallet/wallet-core-chain-contract'

const mocks = vi.hoisted(() => ({
    fetchPortfolioHistory: vi.fn(),
    hasBalanceHistory: true,
}))

vi.mock('../../chain-adapter', () => ({
    fetchPortfolioHistory: mocks.fetchPortfolioHistory,
}))

vi.mock('@perawallet/wallet-core-chain-shared', () => ({
    useChainCapability: () => mocks.hasBalanceHistory,
}))

import { usePerAccountHistoryQuery } from '../usePerAccountHistoryQuery'

const SCOPE: ChainScope = { chainId: 'algorand', networkId: 'mainnet' }

const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(
        QueryClientProvider,
        {
            client: new QueryClient({
                defaultOptions: { queries: { retry: false } },
            }),
        },
        children,
    )

beforeEach(() => {
    vi.resetAllMocks()
    mocks.hasBalanceHistory = true
})

describe('usePerAccountHistoryQuery', () => {
    it('reads each address on its own and returns the histories in order', async () => {
        mocks.fetchPortfolioHistory.mockImplementation(
            async ([address]: string[]) =>
                address === 'A' ? [{ usdValue: 1 }] : null,
        )

        const { result } = renderHook(
            () => usePerAccountHistoryQuery(['A', 'B'], 'one-day', SCOPE),
            { wrapper },
        )

        await waitFor(() =>
            expect(result.current.histories).toEqual([[{ usdValue: 1 }], null]),
        )
        expect(mocks.fetchPortfolioHistory).toHaveBeenCalledWith(
            ['A'],
            'one-day',
            SCOPE,
        )
        expect(mocks.fetchPortfolioHistory).toHaveBeenCalledWith(
            ['B'],
            'one-day',
            SCOPE,
        )
    })

    it.each([
        ['disabled', true, false],
        ['on a chain without history', false, true],
    ])('reads nothing when %s', (_, hasBalanceHistory, enabled) => {
        mocks.hasBalanceHistory = hasBalanceHistory

        const { result } = renderHook(
            () => usePerAccountHistoryQuery(['A'], 'one-day', SCOPE, enabled),
            { wrapper },
        )

        expect(result.current.histories).toEqual([null])
        expect(mocks.fetchPortfolioHistory).not.toHaveBeenCalled()
    })
})
